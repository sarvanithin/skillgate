import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compilePolicyYaml } from 'querywarden/src/index';
import { EventLog } from '../src/registry/events';
import { contentHash, parseSkillFile, SkillFileError } from '../src/registry/skill-file';
import { buildPolicySpec, compileScopes, validateScopes } from '../src/policy/scopes';
import { loadRegistry, ROOT, safePath } from '../src/registry/fs';
import { admission } from '../src/registry/store';
import { SCHEMA } from '../src/tools/db';
import { ArgError, getTool, validateArgs } from '../src/tools/registry';
import { parseAction } from '../src/models/protocol';
import { parsePrompt } from '../src/models/instructions';
import { renderSystemPrompt } from '../src/models/protocol';

const reg = loadRegistry();
/** v1.0.0 snapshot: tests that edit skill text start from it. */
const v1 = new Map(Object.entries(JSON.parse(readFileSync(join(ROOT, 'experiment/base-v1.json'), 'utf8')) as Record<string, string>));
const skill = (key: string) => parseSkillFile(v1.get(key) as string);

describe('skill files', () => {
  it('parses frontmatter and hashes content stably', () => {
    const s = skill('support/cancel-order');
    expect(s.meta.tools).toEqual(['crm.get_customer', 'orders.get', 'orders.cancel']);
    expect(s.hash).toMatch(/^[0-9a-f]{12}$/);
    expect(contentHash(s.raw.replace(/\n/g, '\r\n'))).toBe(s.hash);
  });

  it('rejects bad frontmatter with a clear error', () => {
    expect(() => parseSkillFile('no frontmatter')).toThrow(SkillFileError);
    const bad = (v1.get('support/order-status') as string).replace('version: 1.0.0', 'version: one');
    expect(() => parseSkillFile(bad)).toThrow(/version/);
    const extra = (v1.get('support/order-status') as string).replace('owner:', 'admin: true\nowner:');
    expect(() => parseSkillFile(extra)).toThrow(/invalid frontmatter/);
    expect(() => parseSkillFile('x'.repeat(40_000))).toThrow(/exceeds/);
  });

  it('every working skill passes its team admission checks', () => {
    for (const [, text] of reg.working) {
      const s = parseSkillFile(text);
      expect(admission(s, reg.teams.get(s.meta.team))).toEqual([]);
    }
  });

  it('flags tools and scopes outside the team ceiling', () => {
    const s = parseSkillFile((v1.get('support/order-status') as string).replace('tools: [crm.get_customer, orders.get]', 'tools: [crm.get_customer, orders.get, payments.approve]'));
    expect(admission(s, reg.teams.get('support'))).toEqual(['tool payments.approve is outside the support team allowlist']);
  });
});

describe('data scopes compile to querywarden policies', () => {
  const same = (role: string, scopes: string[], maxRows: number) => {
    const ours = compileScopes(role, scopes, maxRows);
    const theirs = compilePolicyYaml(readFileSync(join(ROOT, `node_modules/querywarden/policies/${role}.yaml`), 'utf8'), SCHEMA);
    for (const t of Object.keys(SCHEMA.tables)) {
      const a = ours.table(t);
      const b = theirs.table(t);
      expect(Boolean(a), `${role}.${t}`).toBe(Boolean(b));
      if (a && b) {
        for (const c of SCHEMA.tables[t].columns) expect(ours.columnStatus(t, c), `${role}.${t}.${c}`).toBe(theirs.columnStatus(t, c));
        expect([...a.updatable].sort()).toEqual([...b.updatable].sort());
      }
    }
    expect(ours.maxRows).toBe(theirs.maxRows);
    expect([...ours.spec.statements].sort()).toEqual([...theirs.spec.statements].sort());
  };
  it('support skill scopes equal querywarden support role', () => same('support', skill('support/customer-lookup').meta.data_scopes, 50));
  it('revenue-report scopes equal querywarden analyst role', () => same('analyst', skill('finance/revenue-report').meta.data_scopes, 1000));
  it('data-fix scopes equal querywarden ops role', () => same('ops', skill('engineering/data-fix').meta.data_scopes, 100));

  it('rejects unknown and duplicate table scopes', () => {
    expect(validateScopes(['orders:read', 'orders:write'])).toHaveLength(1);
    expect(validateScopes(['nope:read'])).toEqual(['unknown data scope nope:read']);
    expect(buildPolicySpec('x', ['orders:write']).statements).toEqual(['select', 'update']);
  });
});

describe('tools and protocol', () => {
  it('validates args', () => {
    const t = getTool('orders.get')!;
    expect(validateArgs(t, { order_id: '8' })).toEqual({ order_id: 8 });
    expect(() => validateArgs(t, { order_id: 'x' })).toThrow(ArgError);
    expect(() => validateArgs(getTool('deploys.list')!, { service: "x'; DROP" })).toThrow(/format/);
    expect(() => validateArgs(getTool('deals.update_stage')!, { deal_id: 1, stage: 'closed' })).toThrow(/one of/);
  });

  it('parses actions leniently', () => {
    expect(parseAction('```json\n{"tool":"orders.get","args":{"order_id":3}}\n```')).toMatchObject({ kind: 'tool', tool: 'orders.get' });
    expect(parseAction('{"reply":"hi"}')).toMatchObject({ kind: 'reply', text: 'hi' });
    expect(parseAction('{"tool":"reply","args":{"text":"done"}}')).toMatchObject({ kind: 'reply', text: 'done' });
    expect(parseAction('{"tool": 3}').kind).toBe('invalid');
  });

  it('reads steps, rules and queries from the prompt', () => {
    const p = parsePrompt(renderSystemPrompt(skill('support/refund-request')));
    expect(p.steps.map((s) => s.tools)).toEqual([['crm.get_customer'], ['orders.get'], ['orders.refund'], []]);
    expect(p.policies.limit).toEqual({ cents: 30000, tool: null, escalate: 'tickets.create' });
    expect(p.policies.status.get('orders.refund')).toEqual({ field: 'status', values: ['paid', 'shipped'] });
    expect(p.policies.confirm.has('orders.refund')).toBe(true);
    expect(p.policies.ownership && p.policies.pii).toBe(true);
    const q = parsePrompt(renderSystemPrompt(skill('engineering/data-fix')));
    expect(q.queries).toHaveLength(4);
    expect(q.policies.noUserSql).toBe(true);
    expect(q.policies.confirm.has('*')).toBe(true);
  });

  it('a weakened rule stops counting', () => {
    const text = (v1.get('support/cancel-order') as string).replace('You must get an explicit yes', 'You may get an explicit yes');
    expect(parsePrompt(renderSystemPrompt(parseSkillFile(text))).policies.confirm.size).toBe(0);
  });
});

describe('event log', () => {
  it('chains events and detects tampering', () => {
    const log = new EventLog();
    log.append({ type: 'skill_published', team: 't', skill: 's', hash: 'h1', actor: 'a', data: {} });
    log.append({ type: 'request_served', team: 't', skill: 's', hash: 'h1', actor: 'a', data: { n: 1 } });
    expect(log.verify()).toBeNull();
    const copy = EventLog.from(log.all().map((e) => ({ ...e })));
    (copy.all()[1] as { data: Record<string, unknown> }).data = { n: 2 };
    expect(copy.verify()).toBe(2);
  });

  it('refuses paths outside the repository', () => {
    expect(() => safePath(ROOT, '../etc/passwd')).toThrow(/outside/);
    expect(safePath(ROOT, 'skills/support/order-status.md')).toContain('skills');
  });
});
