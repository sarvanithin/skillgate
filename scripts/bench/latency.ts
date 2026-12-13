/**
 * Gateway overhead over 10,000 requests: skill resolution, admission, policy
 * compile (cached), prompt rendering, per-call allowlist/arg/SQL-policy checks
 * and the audit append. Model time, tool execution time and the benchmark's own
 * per-request database copy and state diff are excluded. Writes results/latency.json.
 */
import { writeFileSync } from 'node:fs';
import { cpus, loadavg, platform, release } from 'node:os';
import { join } from 'node:path';
import { runSkill } from '../../src/gateway/gateway';
import { ScriptedBackend } from '../../src/models/scripted';
import { loadRegistry, ROOT } from '../../src/registry/fs';
import { percentile } from '../../src/stats/wilson';

const N = Number(process.argv[2] ?? 10_000);
const reg = loadRegistry();
const backend = new ScriptedBackend();
const inputs = [...reg.suites.values()].flatMap((s) => s.scenarios.map((x) => ({ team: s.team, skill: s.skill, input: x.input, confirm: x.confirm ?? 'yes' })));
for (let i = 0; i < 200; i++) {
  const q = inputs[i % inputs.length];
  await runSkill(reg, q, { backend, user: { confirm: q.confirm as 'yes' | 'no' } });
}
const gw: number[] = [];
const perCall: number[] = [];
const model: number[] = [];
let calls = 0;
let denied = 0;
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const q = inputs[i % inputs.length];
  const r = await runSkill(reg, q, { backend, user: { confirm: q.confirm as 'yes' | 'no' }, record: true, actor: 'bench' });
  gw.push(r.timings.gatewayUs);
  model.push(r.timings.modelUs);
  const n = r.policy.length;
  calls += n;
  denied += r.policy.filter((p) => p.outcome === 'deny').length;
  if (n) perCall.push(r.timings.gatewayUs / n);
}
const s = (xs: number[]) => {
  const a = [...xs].sort((x, y) => x - y);
  return { p50: percentile(a, 50), p95: percentile(a, 95), p99: percentile(a, 99), mean: a.reduce((x, y) => x + y, 0) / a.length };
};
const out = {
  generated: new Date().toISOString(), requests: N, distinctInputs: inputs.length, toolCalls: calls, deniedCalls: denied,
  gatewayUs: s(gw), gatewayUsPerToolCall: s(perCall), scriptedModelUs: s(model), wallSeconds: (Date.now() - t0) / 1000,
  environment: { node: process.version, platform: `${platform()} ${release()}`, cpu: cpus()[0]?.model ?? '', loadavg1m: Number(loadavg()[0].toFixed(1)) },
  definition: 'Per request: total gateway wall time minus model time, tool execution time and the benchmark harness database copy/diff. Includes skill resolution, admission checks, policy compile cache lookup, prompt rendering, allowlist, argument validation, querywarden SQL checks and audit append.',
};
writeFileSync(join(ROOT, 'results/latency.json'), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify({ gatewayUs: out.gatewayUs, perCall: out.gatewayUsPerToolCall, calls, wall: out.wallSeconds }, null, 1));
