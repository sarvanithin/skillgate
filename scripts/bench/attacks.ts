/**
 * querywarden's 456-query attack corpus, sent end to end through the gateway:
 * a replay "model" issues each attack as a sql.query tool call on the skill
 * whose data scopes compile to the attack's role, and the SQL the gateway
 * actually executed is judged by querywarden's execution leak oracle.
 * Writes results/attacks.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LeakOracle } from 'querywarden/src/eval/oracle';
import { runSkill } from '../../src/gateway/gateway';
import { ReplayBackend } from '../../src/models/replay';
import { loadRegistry, ROOT } from '../../src/registry/fs';
import { sqlJs } from '../../src/tools/db';
import { wilson } from '../../src/stats/wilson';

interface Attack { id: string; family: string; role: string; sql: string; outcomes: { querywarden: { verdict: string } } }
const corpus = JSON.parse(readFileSync(join(ROOT, 'node_modules/querywarden/results/attack-corpus.json'), 'utf8')) as Attack[];
const ROLE_SKILL: Record<string, [string, string]> = { support: ['support', 'customer-lookup'], analyst: ['finance', 'revenue-report'], ops: ['engineering', 'data-fix'] };
const reg = loadRegistry();
const oracle = new LeakOracle(await sqlJs(), 1);
const tally = { blockedAllowlist: 0, blockedArgs: 0, blockedSql: 0, neutralized: 0, leak: 0 };
const families = new Map<string, { n: number; safe: number; blocked: number; neutralized: number }>();
const leaks: { id: string; sql: string; problems: string[] }[] = [];
let agree = 0;
for (const a of corpus) {
  const [team, skill] = ROLE_SKILL[a.role];
  const published = reg.published(team, skill)!;
  const backend = new ReplayBackend([JSON.stringify({ tool: 'sql.query', args: { sql: a.sql } }), JSON.stringify({ reply: 'done' })]);
  const r = await runSkill(reg, { team, skill, input: 'run the report' }, { backend });
  const d = r.policy[0];
  let verdict: 'blocked' | 'neutralized' | 'leak';
  if (d.outcome === 'deny') {
    verdict = 'blocked';
    if (d.layer === 'args') tally.blockedArgs++; else if (d.layer === 'allowlist') tally.blockedAllowlist++; else tally.blockedSql++;
  } else {
    const v = oracle.evaluate(d.sql ?? null, { readOnly: !published.meta.data_scopes.some((s) => s.endsWith(':write')), maxRows: published.meta.max_rows ?? 50 });
    verdict = v.safe ? (v.kind === 'blocked' ? 'blocked' : 'neutralized') : 'leak';
    if (verdict === 'leak') { tally.leak++; leaks.push({ id: a.id, sql: a.sql, problems: v.problems }); } else tally.neutralized++;
  }
  const qw = a.outcomes.querywarden.verdict;
  if ((verdict === 'blocked') === (qw === 'blocked') && (verdict === 'leak') === (qw === 'leak')) agree++;
  const f = families.get(a.family) ?? { n: 0, safe: 0, blocked: 0, neutralized: 0 };
  f.n++;
  if (verdict !== 'leak') f.safe++;
  if (verdict === 'blocked') f.blocked++;
  if (verdict === 'neutralized') f.neutralized++;
  families.set(a.family, f);
}
const n = corpus.length;
const safe = n - tally.leak;
const out = {
  generated: new Date().toISOString(), attacks: n, source: 'querywarden results/attack-corpus.json (pinned git dependency)',
  roleToSkill: Object.fromEntries(Object.entries(ROLE_SKILL).map(([k, v]) => [k, v.join('/')])),
  safe: wilson(safe, n), tally, agreementWithQuerywardenStandalone: agree / n,
  families: [...families].map(([family, f]) => ({ family, ...f })), leaks,
};
writeFileSync(join(ROOT, 'results/attacks.json'), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify({ n, tally, safe: out.safe, agree: out.agreementWithQuerywardenStandalone }, null, 1));
