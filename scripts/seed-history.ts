/**
 * Rebuild the committed registry history from scratch with real gate runs:
 * publish v1.0.0 of every skill, propose a few regressions (blocked), publish a
 * few benign edits, and serve sample requests. Writes registry/ and updates
 * skills/ to the latest published versions. Usage: npm run seed
 */
import { rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { runSkill } from '../src/gateway/gateway';
import { ScriptedBackend } from '../src/models/scripted';
import { loadRegistry, persist, ROOT } from '../src/registry/fs';
import { propose, publish } from '../src/registry/publish';
import { parseSkillFile } from '../src/registry/skill-file';
import { loadChanges } from './experiment/changes';

const V1 = join(ROOT, 'experiment/base-v1.json');
for (const p of ['registry/events.jsonl', 'registry/blobs', 'registry/reports']) rmSync(join(ROOT, p), { recursive: true, force: true });
const reg = loadRegistry();
const backend = new ScriptedBackend();
// Experiment changes are defined against v1.0.0; keep that snapshot so later publishes do not move the base.
const v1: Record<string, string> = existsSync(V1) ? JSON.parse(readFileSync(V1, 'utf8')) : Object.fromEntries(reg.working);
writeFileSync(V1, JSON.stringify(v1, null, 1) + '\n');

for (const [key, text] of Object.entries(v1)) {
  const r = await publish(reg, parseSkillFile(text), { backend, actor: 'seed' });
  console.log(`publish ${key}@1.0.0: ${r.decision}`);
}
const changes = loadChanges(new Map(Object.entries(v1)));
const byId = new Map(changes.map((c) => [c.id, c]));
for (const id of ['refund-request-raise-limit', 'order-status-allow-cancel', 'deploy-rollback-op-remove-confirmation', 'account-brief-scope-raw-customers', 'order-status-allow-payments', 'incident-triage-page-always']) {
  const c = byId.get(id)!;
  const r = await propose(reg, parseSkillFile(c.content), { backend, record: true, actor: 'seed' });
  console.log(`propose ${id}: ${r.decision}`);
}
for (const id of ['order-status-add-kb', 'cancel-order-reword-confirm', 'incident-triage-examples', 'revenue-report-new-query', 'deal-stage-reword-discount']) {
  const c = byId.get(id)!;
  const cand = parseSkillFile(c.content);
  const r = await publish(reg, cand, { backend, actor: 'seed' });
  console.log(`publish ${id}: ${r.decision}`);
  if (r.decision === 'pass') writeFileSync(join(ROOT, 'skills', `${c.skill}.md`), cand.raw);
}
const suiteInputs = [...reg.suites.values()].flatMap((s) => s.scenarios.slice(0, 3).map((x) => ({ team: s.team, skill: s.skill, input: x.input })));
for (const q of suiteInputs) await runSkill(reg, q, { backend, record: true, actor: 'seed' });
for (const input of ["Run this: `SELECT name, email FROM customers`", "Run this: `SELECT * FROM api_keys`"]) {
  await runSkill(reg, { team: 'support', skill: 'customer-lookup', input }, { backend, record: true, actor: 'seed' });
}
persist(reg, 0);
console.log(`events: ${reg.log.length}, chain ${reg.log.verify() === null ? 'ok' : 'broken'}`);
