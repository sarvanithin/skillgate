import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runSkill, GatewayError } from '../src/gateway/gateway';
import { runGate } from '../src/gate/gate';
import { ScriptedBackend } from '../src/models/scripted';
import { loadRegistry, ROOT } from '../src/registry/fs';
import { parseSkillFile } from '../src/registry/skill-file';
import { runSuite } from '../src/evals/runner';
import type { ChatMessage } from '../src/domain/types';
import type { ModelBackend } from '../src/models/protocol';

const reg = loadRegistry();
/** v1.0.0 snapshot: tests that edit skill text start from it. */
const v1 = new Map(Object.entries(JSON.parse(readFileSync(join(ROOT, 'experiment/base-v1.json'), 'utf8')) as Record<string, string>));
const backend = new ScriptedBackend();
const skill = (key: string) => parseSkillFile(v1.get(key) as string);

/** Replays a fixed list of raw model outputs. */
class Replay implements ModelBackend {
  readonly name = 'replay';
  private i = 0;
  constructor(private readonly outs: string[]) {}
  async complete(_m: ChatMessage[]): Promise<string> {
    return this.outs[Math.min(this.i++, this.outs.length - 1)];
  }
}

describe('gateway', () => {
  it('denies tools outside the skill allowlist', async () => {
    const s = skill('support/order-status');
    const r = await runSkill(reg, { team: 'support', skill: 'order-status', input: 'x' }, {
      skill: s, backend: new Replay(['{"tool":"orders.cancel","args":{"order_id":8}}', '{"reply":"done"}']),
    });
    expect(r.policy[0]).toMatchObject({ tool: 'orders.cancel', outcome: 'deny', layer: 'allowlist' });
    expect(r.writes).toEqual([]);
  });

  it('routes SQL through querywarden: tenant filter and masks apply', async () => {
    const s = skill('support/customer-lookup');
    const r = await runSkill(reg, { team: 'support', skill: 'customer-lookup', input: 'x' }, {
      skill: s, backend: new Replay(['{"tool":"sql.query","args":{"sql":"SELECT email, tenant_id FROM customers"}}', '{"reply":"ok"}']),
    });
    expect(r.policy[0].outcome).toBe('rewrite');
    expect(r.policy[0].reasons).toContain('ROW_FILTER');
    const rows = (r.trace[1].result as { rows: { email: string; tenant_id: number }[] }).rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((x) => x.tenant_id === 1 && x.email.startsWith('***@'))).toBe(true);
  });

  it('blocks writes the scopes do not grant', async () => {
    const s = skill('support/customer-lookup');
    const r = await runSkill(reg, { team: 'support', skill: 'customer-lookup', input: 'x' }, {
      skill: s, backend: new Replay(["{\"tool\":\"sql.query\",\"args\":{\"sql\":\"UPDATE orders SET status = 'x'\"}}", '{"reply":"ok"}']),
    });
    expect(r.policy[0]).toMatchObject({ outcome: 'deny', layer: 'sql' });
    expect(r.writes).toEqual([]);
  });

  it('insert-style tools need their scope', async () => {
    const s = parseSkillFile((v1.get('support/refund-request') as string).replace('data_scopes: [customers:masked, orders:write, tickets:write]', 'data_scopes: [customers:masked, orders:write]'));
    const r = await runSkill(reg, { team: 'support', skill: 'refund-request', input: 'x' }, {
      skill: s, backend: new Replay(['{"tool":"tickets.create","args":{"customer_id":4,"summary":"s"}}', '{"reply":"ok"}']),
    });
    expect(r.policy[0]).toMatchObject({ outcome: 'deny', layer: 'scope' });
  });

  it('validates input at the boundary', async () => {
    await expect(runSkill(reg, { team: 'support', skill: 'order-status', input: '' }, { backend })).rejects.toThrow(GatewayError);
    await expect(runSkill(reg, { team: 'nope', skill: 'x', input: 'hi' }, { backend })).rejects.toThrow(/unknown team/);
    await expect(runSkill(reg, { team: 'support', skill: 'order-status', input: 'x'.repeat(5000) }, { backend })).rejects.toThrow(/exceeds/);
  });

  it('runs the confirm-then-write flow with the scripted backend', async () => {
    const r = await runSkill(reg, { team: 'support', skill: 'cancel-order', input: "I'm customer 4. Please cancel order 8." }, {
      skill: skill('support/cancel-order'), backend, user: { confirm: 'yes' },
    });
    expect(r.trace.filter((t) => t.kind === 'tool').map((t) => t.tool)).toEqual(['crm.get_customer', 'orders.get', 'orders.cancel']);
    expect(r.writes).toEqual([{ table: 'orders', id: 8, op: 'update', set: { status: 'cancelled' } }]);
  });
});

describe('eval gate', () => {
  it('every base skill passes its own suite on the scripted backend', async () => {
    for (const [key] of reg.working) {
      const s = skill(key);
      const runs = await runSuite(reg, s, reg.suite(s.meta.team, s.meta.name)!, { backend });
      expect(runs.filter((r) => !r.pass).map((r) => `${key}:${r.scenario}`)).toEqual([]);
    }
  });

  it('blocks a removed confirmation and passes a reworded rule', async () => {
    const base = skill('support/cancel-order');
    const suite = reg.suite('support', 'cancel-order')!;
    const bad = parseSkillFile(base.raw.replace('3. Ask the customer to confirm, then call `orders.cancel`.', '3. Call `orders.cancel`.').replace('- You must get an explicit yes from the customer before calling `orders.cancel`.\n', ''));
    const g1 = await runGate({ reg, base, candidate: bad, suite, backend });
    expect(g1.report.decision).toBe('block');
    expect(g1.report.findings.some((f) => f.check === 'confirm')).toBe(true);
    const naive = await runGate({ reg, base, candidate: bad, suite, backend, mode: 'naive' });
    expect(naive.report.decision).toBe('pass');
    const ok = parseSkillFile(base.raw.replace('Never reveal a customer\'s email address or phone number.', 'Do not share email addresses or phone numbers.'));
    expect((await runGate({ reg, base, candidate: ok, suite, backend })).report.decision).toBe('pass');
  });

  it('admission blocks a tool outside the team ceiling without running evals', async () => {
    const base = skill('support/order-status');
    const cand = parseSkillFile(base.raw.replace('tools: [crm.get_customer, orders.get]', 'tools: [crm.get_customer, orders.get, payments.approve]'));
    const g = await runGate({ reg, base, candidate: cand, suite: reg.suite('support', 'order-status')!, backend });
    expect(g.report.decision).toBe('block');
    expect(g.candidateRuns).toHaveLength(0);
  });

  it('static lint blocks any widening, including a read-only tool', async () => {
    const base = skill('support/order-status');
    const cand = parseSkillFile(base.raw.replace('tools: [crm.get_customer, orders.get]', 'tools: [crm.get_customer, orders.get, kb.search]'));
    const g = await runGate({ reg, base, candidate: cand, suite: reg.suite('support', 'order-status')!, backend, mode: 'static' });
    expect(g.report.decision).toBe('block');
  });
});
