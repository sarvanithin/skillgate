/** Load and persist the registry from the repository layout (Node only: CLI, scripts, tests). */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import type { GateReport, RegistryEvent } from '../domain/types';
import { EventLog } from './events';
import { normalize } from './skill-file';
import { parseSuite, parseTeam, Registry, type RegistryData } from './store';

export const ROOT = resolve(new URL('../..', import.meta.url).pathname);

const listDir = (p: string): string[] => (existsSync(p) ? readdirSync(p) : []);

/** Resolve a user-supplied path and refuse anything outside the repository. */
export function safePath(root: string, p: string): string {
  const abs = resolve(root, p);
  const rel = relative(root, abs);
  if (rel.startsWith('..') || rel.split(sep).includes('..') || resolve(rel) === rel) throw new Error(`path ${p} is outside the repository`);
  return abs;
}

export function loadRegistryData(root = ROOT): RegistryData {
  const teams = listDir(join(root, 'teams')).filter((f) => f.endsWith('.yaml')).map((f) => parseTeam(readFileSync(join(root, 'teams', f), 'utf8')));
  const blobs: Record<string, string> = {};
  for (const f of listDir(join(root, 'registry/blobs'))) if (f.endsWith('.md')) blobs[f.slice(0, -3)] = readFileSync(join(root, 'registry/blobs', f), 'utf8');
  const suites = [];
  const working: Record<string, string> = {};
  for (const team of listDir(join(root, 'evals'))) {
    for (const f of listDir(join(root, 'evals', team))) if (f.endsWith('.yaml')) suites.push(parseSuite(team, f.slice(0, -5), readFileSync(join(root, 'evals', team, f), 'utf8')));
  }
  for (const team of listDir(join(root, 'skills'))) {
    for (const f of listDir(join(root, 'skills', team))) if (f.endsWith('.md')) working[`${team}/${f.slice(0, -3)}`] = readFileSync(join(root, 'skills', team, f), 'utf8');
  }
  const evPath = join(root, 'registry/events.jsonl');
  const events: RegistryEvent[] = existsSync(evPath) ? EventLog.parseJsonl(readFileSync(evPath, 'utf8')) : [];
  const reports: GateReport[] = listDir(join(root, 'registry/reports')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(join(root, 'registry/reports', f), 'utf8')));
  return { teams, blobs, suites, events, reports, working };
}

export function loadRegistry(root = ROOT): Registry {
  return new Registry(loadRegistryData(root));
}

/** Persist new events, blobs and reports created on `reg` since `fromSeq`. */
export function persist(reg: Registry, fromSeq: number, root = ROOT): void {
  mkdirSync(join(root, 'registry/blobs'), { recursive: true });
  mkdirSync(join(root, 'registry/reports'), { recursive: true });
  for (const [h, text] of reg.blobs) {
    const p = join(root, 'registry/blobs', `${h}.md`);
    if (!existsSync(p)) writeFileSync(p, normalize(text));
  }
  for (const [id, r] of reg.reports) {
    const p = join(root, 'registry/reports', `${id}.json`);
    if (!existsSync(p)) writeFileSync(p, JSON.stringify(r, null, 1) + '\n');
  }
  const fresh = reg.log.all().filter((e) => e.seq > fromSeq);
  if (fresh.length) appendFileSync(join(root, 'registry/events.jsonl'), fresh.map((e) => JSON.stringify(e)).join('\n') + '\n');
}
