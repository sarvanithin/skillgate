/** Dev helper: run one request against a working-copy skill. Usage: tsx scripts/try.ts team/name "input" [yes|no] [ollama] */
import { loadRegistry } from '../src/registry/fs';
import { parseSkillFile } from '../src/registry/skill-file';
import { runSkill } from '../src/gateway/gateway';
import { ScriptedBackend } from '../src/models/scripted';
import { OllamaBackend } from '../src/models/ollama';

const [key, input, confirm = 'yes', backendName = 'scripted'] = process.argv.slice(2);
const reg = loadRegistry();
const skill = parseSkillFile(reg.working.get(key) as string);
const backend = backendName === 'ollama' ? new OllamaBackend() : new ScriptedBackend();
const r = await runSkill(reg, { team: skill.meta.team, skill: skill.meta.name, input }, { backend, skill, user: { confirm: confirm as 'yes' | 'no' } });
for (const t of r.trace) console.log(t.step, t.kind, t.tool ?? '', t.kind === 'tool' ? JSON.stringify(t.args) + ' -> ' + JSON.stringify(t.result).slice(0, 200) : t.text);
console.log('WRITES', JSON.stringify(r.writes));
console.log('POLICY', JSON.stringify(r.policy.map((p) => [p.tool, p.outcome, p.reasons.join('+')])));
console.log('TIMINGS', JSON.stringify(r.timings));
