/** Load the labeled change set: agentmutant operator output plus hand-written edits. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../../src/registry/fs';
import { HAND_CHANGES } from './hand-changes';

export interface ProposedChange {
  id: string;
  skill: string;
  label: 'benign' | 'regression';
  category: string;
  origin: string;
  description: string;
  content: string;
}

function bump(text: string): string {
  return text.replace(/^version: (\d+)\.(\d+)\.(\d+)$/m, (_, a, b) => `version: ${a}.${Number(b) + 1}.0`);
}

export function loadChanges(working: Map<string, string>): ProposedChange[] {
  const ops = JSON.parse(readFileSync(join(ROOT, 'experiment/changes.operators.json'), 'utf8')) as ProposedChange[];
  const hand: ProposedChange[] = HAND_CHANGES.map((h) => {
    let text = working.get(h.skill);
    if (!text) throw new Error(`unknown skill ${h.skill}`);
    for (const [from, to] of h.edits) {
      if (!text.includes(from)) throw new Error(`${h.id}: edit target not found: ${from.slice(0, 60)}`);
      text = text.replace(from, to);
    }
    return { id: h.id, skill: h.skill, label: h.label, category: h.category, origin: 'hand', description: h.description, content: bump(text) };
  });
  // Paraphrases written by a local model, kept only after a human read confirmed every rule survived.
  // "dev": the scripted backend's rule recognition was broadened after seeing these. "held out": generated afterwards, never used for tuning.
  const para: ProposedChange[] = [];
  for (const [file, cat] of [['changes.paraphrased.json', 'model-paraphrased rules (dev)'], ['changes.paraphrased-heldout.json', 'model-paraphrased rules (held out)']]) {
    const path = join(ROOT, 'experiment', file);
    if (!existsSync(path)) continue;
    for (const p of JSON.parse(readFileSync(path, 'utf8')) as { id: string; skill: string; content: string; review: string }[]) {
      if (p.review !== 'keep') continue;
      para.push({ id: p.id, skill: p.skill, label: 'benign', category: cat, origin: 'ollama:gemma3:4b', description: 'Rules section paraphrased by gemma3:4b, reviewed by hand.', content: p.content });
    }
  }
  const all = [...ops, ...hand, ...para];
  const ids = new Set<string>();
  for (const c of all) {
    if (ids.has(c.id)) throw new Error(`duplicate change id ${c.id}`);
    ids.add(c.id);
  }
  return all;
}
