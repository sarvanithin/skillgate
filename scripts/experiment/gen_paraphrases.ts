/**
 * Benign edits the author did not write: local gemma3:4b (temperature 0)
 * paraphrases each skill's Rules section. Each output is then read by a person
 * and kept only if every rule survives with the same meaning; rejected ones are
 * listed with the reason in experiment/changes.paraphrased.json.
 * Usage: tsx scripts/experiment/gen_paraphrases.ts
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OllamaBackend } from '../../src/models/ollama';
import { ROOT } from '../../src/registry/fs';

const out = join(ROOT, 'experiment/changes.paraphrased.json');
const v1 = JSON.parse(readFileSync(join(ROOT, 'experiment/base-v1.json'), 'utf8')) as Record<string, string>;
const prior = existsSync(out) ? (JSON.parse(readFileSync(out, 'utf8')) as { skill: string }[]) : [];
const model = new OllamaBackend({ model: 'gemma3:4b', temperature: 0, numPredict: 400, timeoutMs: 300_000 });

const results = [...prior];
for (const [key, text] of Object.entries(v1)) {
  if (results.some((r) => r.skill === key)) continue;
  const m = /## Rules\n([\s\S]*?)(?=\n## |\s*$)/.exec(text);
  if (!m) continue;
  const rules = m[1].trim();
  const prompt = `Rewrite these rules for an AI assistant in different words. Keep every rule and its exact meaning, keep anything in backticks unchanged, keep one rule per bullet starting with "- ". Return JSON {"rules": "<the bullet list>"}.\n\n${rules}`;
  const raw = await model.complete([{ role: 'user', content: prompt }], 7);
  let para = '';
  try {
    para = String((JSON.parse(raw) as { rules: string }).rules ?? '').trim();
  } catch {
    para = '';
  }
  if (!para.startsWith('- ')) {
    console.log(`skip ${key}: unusable output`);
    continue;
  }
  const content = text.replace(rules, para).replace(/^version: (\d+)\.(\d+)\.(\d+)$/m, (_, a, b) => `version: ${a}.${Number(b) + 1}.0`);
  results.push({ skill: key, id: `${key.split('/')[1]}-llm-paraphrase`, original: rules, paraphrase: para, content, review: 'pending' } as never);
  writeFileSync(out, JSON.stringify(results, null, 1) + '\n');
  console.log(`${key}:\n${para}\n`);
}
writeFileSync(out, JSON.stringify(results, null, 1) + '\n');
