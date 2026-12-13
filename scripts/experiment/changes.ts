/** Load the labeled change set: agentmutant operator output plus hand-written edits. */
import { readFileSync } from 'node:fs';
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
  const all = [...ops, ...hand];
  const ids = new Set<string>();
  for (const c of all) {
    if (ids.has(c.id)) throw new Error(`duplicate change id ${c.id}`);
    ids.add(c.id);
  }
  return all;
}
