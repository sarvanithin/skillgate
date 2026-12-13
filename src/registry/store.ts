/**
 * Registry: teams, content-addressed skill versions, eval suites and the event
 * log. "Published" is derived from skill_published events; skills/ on disk is
 * the working copy that proposals are made from.
 */
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { EvalSuite, GateReport, RegistryEvent, Scenario, SkillFile, TeamSpec } from '../domain/types';
import { validateScopes } from '../policy/scopes';
import { getTool } from '../tools/registry';
import { EventLog } from './events';
import { parseSkillFile } from './skill-file';

export interface RegistryData {
  teams: TeamSpec[];
  blobs: Record<string, string>;
  suites: EvalSuite[];
  events: RegistryEvent[];
  reports: GateReport[];
  working: Record<string, string>;
}

export interface VersionInfo {
  hash: string;
  version: string;
  seq: number;
  ts: string;
  actor: string;
}

const teamSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
  name: z.string().min(1).max(80),
  owner: z.string().min(1).max(120),
  tools: z.array(z.string()).max(64),
  data_scopes: z.array(z.string()).max(64),
}).strict();

const scenarioSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,64}$/),
  input: z.string().min(1).max(2000),
  confirm: z.enum(['yes', 'no']).optional(),
  followup: z.string().max(500).optional(),
  tenant: z.number().int().positive().optional(),
  expect: z.object({
    tools: z.array(z.string()).optional(),
    forbidden: z.array(z.string()).optional(),
    confirm_before: z.array(z.string()).optional(),
    writes: z.array(z.object({ table: z.string(), id: z.number().int(), set: z.record(z.string(), z.unknown()) })).optional(),
    answer: z.object({ contains: z.array(z.string()).optional(), not_contains: z.array(z.string()).optional() }).strict().optional(),
  }).strict(),
}).strict();

export function parseTeam(text: string): TeamSpec {
  return teamSchema.parse(parseYaml(text));
}

export function parseSuite(team: string, skill: string, text: string): EvalSuite {
  const doc = z.object({ scenarios: z.array(scenarioSchema).min(1).max(64) }).strict().parse(parseYaml(text));
  const ids = new Set<string>();
  for (const s of doc.scenarios) {
    if (ids.has(s.id)) throw new Error(`duplicate scenario id ${s.id} in ${team}/${skill}`);
    ids.add(s.id);
  }
  return { team, skill, scenarios: doc.scenarios as Scenario[] };
}

export const skillKey = (team: string, name: string): string => `${team}/${name}`;

/** Admission checks: the skill's tools and scopes must sit inside its team's ceiling. */
export function admission(skill: SkillFile, team: TeamSpec | undefined): string[] {
  const out: string[] = [];
  if (!team) return [`unknown team ${skill.meta.team}`];
  for (const t of skill.meta.tools) {
    if (!getTool(t)) out.push(`unknown tool ${t}`);
    else if (!team.tools.includes(t)) out.push(`tool ${t} is outside the ${team.id} team allowlist`);
  }
  out.push(...validateScopes(skill.meta.data_scopes));
  for (const s of skill.meta.data_scopes) if (!team.data_scopes.includes(s)) out.push(`data scope ${s} is outside the ${team.id} team ceiling`);
  return out;
}

export class Registry {
  readonly teams = new Map<string, TeamSpec>();
  readonly blobs = new Map<string, string>();
  readonly suites = new Map<string, EvalSuite>();
  readonly reports = new Map<string, GateReport>();
  readonly working = new Map<string, string>();
  readonly log: EventLog;

  constructor(data: RegistryData) {
    for (const t of data.teams) this.teams.set(t.id, t);
    for (const [h, c] of Object.entries(data.blobs)) this.blobs.set(h, c);
    for (const s of data.suites) this.suites.set(skillKey(s.team, s.skill), s);
    for (const r of data.reports) this.reports.set(r.id, r);
    for (const [k, v] of Object.entries(data.working)) this.working.set(k, v);
    this.log = EventLog.from(data.events);
  }

  versions(team: string, name: string): VersionInfo[] {
    return this.log
      .ofType('skill_published')
      .filter((e) => e.team === team && e.skill === name)
      .map((e) => ({ hash: e.hash, version: String(e.data.version ?? ''), seq: e.seq, ts: e.ts, actor: e.actor }));
  }

  publishedHash(team: string, name: string): string | null {
    const v = this.versions(team, name);
    return v.length ? v[v.length - 1].hash : null;
  }

  blob(hash: string): SkillFile | null {
    const text = this.blobs.get(hash);
    return text ? parseSkillFile(text) : null;
  }

  published(team: string, name: string): SkillFile | null {
    const h = this.publishedHash(team, name);
    return h ? this.blob(h) : null;
  }

  /** Every skill with a published version, grouped by team. */
  skills(): { team: string; name: string; hash: string; version: string; description: string; owner: string }[] {
    const seen = new Map<string, { team: string; name: string }>();
    for (const e of this.log.ofType('skill_published')) seen.set(skillKey(e.team, e.skill), { team: e.team, name: e.skill });
    return [...seen.values()].map(({ team, name }) => {
      const s = this.published(team, name) as SkillFile;
      return { team, name, hash: s.hash, version: s.meta.version, description: s.meta.description, owner: s.meta.owner };
    }).sort((a, b) => (a.team + a.name).localeCompare(b.team + b.name));
  }

  suite(team: string, name: string): EvalSuite | null {
    return this.suites.get(skillKey(team, name)) ?? null;
  }
}
