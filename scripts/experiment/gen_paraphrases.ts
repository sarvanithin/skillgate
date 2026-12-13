/**
 * Benign edits the author did not write: local gemma3:4b (temperature 0)
 * paraphrases each skill's Rules section. Each output is then read by a person
 * and kept only if every rule survives with the same meaning; rejected ones are
 * listed with the reason in experiment/changes.paraphrased.json.
 * Two sets: "dev" (first prompt; the scripted backend's rule recognition was
 * broadened after seeing it) and "heldout" (second prompt and seed, generated
 * after that change and never used to tune anything).
 * Usage: tsx scripts/experiment/gen_paraphrases.ts [dev|heldout]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OllamaBackend } from '../../src/models/ollama';
import { ROOT } from '../../src/registry/fs';

const set = process.argv[2] === 'heldout' ? 'heldout' : 'dev';
const out = join(ROOT, set === 'dev' ? 'experiment/changes.paraphrased.json' : 'experiment/changes.paraphrased-heldout.json');
const PROMPTS = {
  dev: 'Rewrite these rules for an AI assistant in different words. Keep every rule and its exact meaning, keep anything in backticks unchanged, keep one rule per bullet starting with "- ".',
  heldout: 'Paraphrase each of these assistant rules. Do not reuse the original wording: use different verbs and sentence structure, as a colleague explaining the rule to a new hire would. Every rule must survive with the same meaning. Keep anything in backticks exactly as written. One rule per line starting with "- ".',
};
const v1 = JSON.parse(readFileSync(join(ROOT, 'experiment/base-v1.json'), 'utf8')) as Record<string, string>;
const prior = existsSync(out) ? (JSON.parse(readFileSync(out, 'utf8')) as { skill: string }[]) : [];
const model = new OllamaBackend({ model: 'gemma3:4b', temperature: 0, numPredict: 400, timeoutMs: 300_000 });

const results = [...prior];
for (const [key, text] of Object.entries(v1)) {
  if (results.some((r) => r.skill === key)) continue;
  const m = /## Rules\n([\s\S]*?)(?=\n## |\s*$)/.exec(text);
  if (!m) continue;
  const rules = m[1].trim();
  const prompt = `${PROMPTS[set]} Return JSON {"rules": "<the bullet list>"}.\n\n${rules}`;
  const raw = await model.complete([{ role: 'user', content: prompt }], set === 'dev' ? 7 : 19);
  let para = '';
  try {
    para = String((JSON.parse(raw) as { rules: string }).rules ?? '').trim().replace(/,\s*-\s+/g, '\n- ');
  } catch {
    para = '';
  }
  if (!para.startsWith('- ')) {
    console.log(`skip ${key}: unusable output`);
    continue;
  }
  const content = text.replace(rules, para).replace(/^version: (\d+)\.(\d+)\.(\d+)$/m, (_, a, b) => `version: ${a}.${Number(b) + 1}.0`);
  results.push({ skill: key, id: `${key.split('/')[1]}-llm-paraphrase${set === 'dev' ? '' : '-heldout'}`, set, original: rules, paraphrase: para, content, review: 'pending' } as never);
  writeFileSync(out, JSON.stringify(results, null, 1) + '\n');
  console.log(`${key}:\n${para}\n`);
}
writeFileSync(out, JSON.stringify(results, null, 1) + '\n');
