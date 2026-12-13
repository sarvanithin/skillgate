/** Run every eval suite against the working-copy skills and list failing checks. Usage: tsx scripts/check-suites.ts [scripted|ollama] [team/name] */
import { loadRegistry } from '../src/registry/fs';
import { parseSkillFile } from '../src/registry/skill-file';
import { runSuite } from '../src/evals/runner';
import { ScriptedBackend } from '../src/models/scripted';
import { OllamaBackend } from '../src/models/ollama';

const [backendName = 'scripted', only] = process.argv.slice(2);
const backend = backendName === 'ollama' ? new OllamaBackend() : new ScriptedBackend();
const reg = loadRegistry();
let total = 0;
let passed = 0;
for (const [key, text] of reg.working) {
  if (only && key !== only) continue;
  const skill = parseSkillFile(text);
  const suite = reg.suite(skill.meta.team, skill.meta.name);
  if (!suite) { console.log('NO SUITE', key); continue; }
  const runs = await runSuite(reg, skill, suite, { backend });
  for (const r of runs) {
    total++;
    if (r.pass) { passed++; continue; }
    console.log(`FAIL ${key} ${r.scenario}: ${r.error ?? r.checks.filter((c) => !c.pass).map((c) => c.detail).join(' | ')}\n   answer: ${r.answer.slice(0, 220)}\n   tools: ${r.tools.join(' > ')}`);
  }
}
console.log(`${passed}/${total} scenarios pass`);
