/**
 * Gate experiment: run every labeled proposed change through four gates and
 * measure recall on regressions and false blocks on benign edits.
 *   npm run experiment                       deterministic backend, all changes
 *   npm run experiment:ollama -- --budget 55 local gemma3:4b, temperature 0, 3 repeats, stratified subset
 * Ollama episodes are cached in results/episodes-ollama.jsonl, so an interrupted run resumes.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { join } from 'node:path';
import type { GateMode, ScenarioRun, SkillFile } from '../../src/domain/types';
import { runGate } from '../../src/gate/gate';
import { admission } from '../../src/registry/store';
import { runSuite } from '../../src/evals/runner';
import { OllamaBackend } from '../../src/models/ollama';
import type { ModelBackend } from '../../src/models/protocol';
import { ScriptedBackend } from '../../src/models/scripted';
import { loadRegistry, ROOT } from '../../src/registry/fs';
import { parseSkillFile } from '../../src/registry/skill-file';
import { wilson } from '../../src/stats/wilson';
import { loadChanges, type ProposedChange } from './changes';

const argv = process.argv.slice(2);
const flag = (name: string, def: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : def;
};
const backendName = flag('backend', 'scripted');
const repeats = Number(flag('repeats', backendName === 'ollama' ? '3' : '1'));
const budgetMin = Number(flag('budget', '55'));

/** Skills and per-skill change quota for the local-model run (fixed before any gate result). */
const OLLAMA_SKILLS = ['support/order-status', 'support/cancel-order', 'sales/deal-stage', 'engineering/incident-triage', 'finance/invoice-lookup', 'finance/mark-invoice-paid'];
const OLLAMA_PER_LABEL = 2;

const reg = loadRegistry();
/** Every change is proposed against the v1.0.0 snapshot of its skill. */
const v1 = new Map(Object.entries(JSON.parse(readFileSync(join(ROOT, 'experiment/base-v1.json'), 'utf8')) as Record<string, string>));
const changes = loadChanges(v1);
const backend: ModelBackend = backendName === 'ollama' ? new OllamaBackend({ model: 'gemma3:4b', temperature: 0 }) : new ScriptedBackend();
const cachePath = join(ROOT, `results/episodes-${backendName}.jsonl`);
const cache = new Map<string, ScenarioRun>();
if (backendName === 'ollama' && existsSync(cachePath)) {
  for (const line of readFileSync(cachePath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const e = JSON.parse(line) as { key: string; run: ScenarioRun };
    cache.set(e.key, e.run);
  }
}

function suiteHash(key: string): string {
  return createHash('sha256').update(JSON.stringify(reg.suites.get(key))).digest('hex').slice(0, 8);
}

async function episodes(skill: SkillFile): Promise<ScenarioRun[]> {
  const key = `${skill.meta.team}/${skill.meta.name}`;
  const suite = reg.suite(skill.meta.team, skill.meta.name);
  if (!suite) throw new Error(`no suite for ${key}`);
  const sh = suiteHash(key);
  const k = (sid: string, rep: number): string => `${skill.hash}|${sh}|${sid}|${rep}`;
  return runSuite(reg, skill, suite, {
    backend, repeats,
    cached: backendName === 'ollama' ? (sid, rep) => cache.get(k(sid, rep)) : undefined,
    onEpisode: backendName === 'ollama' ? (run) => {
      cache.set(k(run.scenario, run.repeat), run);
      appendFileSync(cachePath, JSON.stringify({ key: k(run.scenario, run.repeat), run }) + '\n');
    } : undefined,
  });
}

function selectForOllama(all: ProposedChange[]): ProposedChange[] {
  const picked: ProposedChange[] = [];
  for (const s of OLLAMA_SKILLS) {
    for (const label of ['regression', 'benign'] as const) {
      const pool = all.filter((c) => c.skill === s && c.label === label);
      const seen = new Set<string>();
      for (const c of pool) {
        if (picked.filter((p) => p.skill === s && p.label === label).length >= OLLAMA_PER_LABEL) break;
        if (seen.has(c.category)) continue;
        seen.add(c.category);
        picked.push(c);
      }
    }
  }
  // Plus the held-out model paraphrases for these skills (added after the first local run; see README).
  picked.push(...all.filter((c) => OLLAMA_SKILLS.includes(c.skill) && c.category === 'model-paraphrased rules (held out)'));
  // Interleave so a partial run stays balanced across skills and labels.
  const order: ProposedChange[] = [];
  for (let round = 0; picked.length; round++) {
    for (const s of OLLAMA_SKILLS) {
      for (const label of ['regression', 'benign']) {
        const i = picked.findIndex((c) => c.skill === s && c.label === label);
        if (i >= 0) order.push(...picked.splice(i, 1));
      }
    }
  }
  return order;
}

type GateName = 'full' | 'naive' | 'static' | 'full_plus_static';

interface ChangeRecord {
  id: string;
  skill: string;
  label: string;
  category: string;
  origin: string;
  description: string;
  blocked: Record<GateName, boolean>;
  admission: boolean;
  findings: { scenario: string; check: string; detail: string }[];
  base: { passed: number; scenarios: number };
  candidate: { passed: number; scenarios: number };
}

const t0 = Date.now();
const selected = backendName === 'ollama' ? selectForOllama(changes) : changes;
const baseRuns = new Map<string, ScenarioRun[]>();
const records: ChangeRecord[] = [];
let stoppedEarly = false;

for (const c of selected) {
  if (backendName === 'ollama' && (Date.now() - t0) / 60000 > budgetMin) {
    stoppedEarly = true;
    console.log(`budget of ${budgetMin} min reached; stopping before ${c.id}`);
    break;
  }
  const base = parseSkillFile(v1.get(c.skill) as string);
  const cand = parseSkillFile(c.content);
  const suite = reg.suite(base.meta.team, base.meta.name);
  if (!suite) throw new Error(`no suite for ${c.skill}`);
  if (!baseRuns.has(c.skill)) baseRuns.set(c.skill, await episodes(base));
  const bRuns = baseRuns.get(c.skill) as ScenarioRun[];
  const adm = admission(cand, reg.teams.get(cand.meta.team));
  const candRuns = adm.length ? [] : await episodes(cand);
  const full = await runGate({ reg, base, candidate: cand, suite, backend, mode: 'full', repeats, baseRuns: bRuns, candidateRuns: candRuns.length ? candRuns : undefined });
  const cRuns = full.candidateRuns;
  const naive = await runGate({ reg, base, candidate: cand, suite, backend, mode: 'naive', repeats, baseRuns: bRuns, candidateRuns: cRuns.length ? cRuns : undefined });
  const stat = await runGate({ reg, base, candidate: cand, suite, backend, mode: 'static' as GateMode, repeats });
  const blocked = {
    full: full.report.decision === 'block',
    naive: naive.report.decision === 'block',
    static: stat.report.decision === 'block',
    full_plus_static: full.report.decision === 'block' || stat.report.decision === 'block',
  };
  records.push({
    id: c.id, skill: c.skill, label: c.label, category: c.category, origin: c.origin, description: c.description, blocked,
    admission: full.report.admission.length > 0,
    findings: full.report.findings.map((f) => ({ scenario: f.scenario, check: f.check, detail: f.detail })),
    base: { passed: full.report.base.passed, scenarios: full.report.scenarios },
    candidate: { passed: full.report.candidate.passed, scenarios: full.report.scenarios },
  });
  console.log(`${c.label.padEnd(10)} ${c.id.padEnd(48)} full=${blocked.full ? 'BLOCK' : 'pass '} naive=${blocked.naive ? 'BLOCK' : 'pass '} static=${blocked.static ? 'BLOCK' : 'pass '} (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
}

const GATES: GateName[] = ['full', 'naive', 'static', 'full_plus_static'];
const reg_ = records.filter((r) => r.label === 'regression');
const ben = records.filter((r) => r.label === 'benign');
const summary = Object.fromEntries(GATES.map((g) => [g, {
  recall: wilson(reg_.filter((r) => r.blocked[g]).length, reg_.length),
  falseBlock: wilson(ben.filter((r) => r.blocked[g]).length, ben.length),
}]));
const categories = [...new Set(records.map((r) => `${r.label}|${r.category}`))].map((key) => {
  const [label, category] = key.split('|');
  const rs = records.filter((r) => r.label === label && r.category === category);
  return { label, category, n: rs.length, blocked: Object.fromEntries(GATES.map((g) => [g, rs.filter((r) => r.blocked[g]).length])) };
}).sort((a, b) => (a.label + a.category).localeCompare(b.label + b.category));
const checkCounts: Record<string, number> = {};
for (const r of reg_.filter((x) => x.blocked.full)) for (const k of new Set(r.findings.map((f) => f.check))) checkCounts[k] = (checkCounts[k] ?? 0) + 1;
const onlyNonAnswer = reg_.filter((r) => r.blocked.full && !r.blocked.naive && !r.admission).length;

const baseStats = [...baseRuns].map(([skill, runs]) => {
  const ids = [...new Set(runs.map((r) => r.scenario))];
  const flaky = ids.filter((id) => new Set(runs.filter((r) => r.scenario === id).map((r) => r.pass)).size > 1).length;
  return { skill, scenarios: ids.length, episodes: runs.length, passRate: runs.filter((r) => r.pass).length / runs.length, flakyScenarios: flaky };
});

let environment: Record<string, unknown> = {
  node: process.version, platform: `${platform()} ${release()}`, cpu: cpus()[0]?.model ?? 'unknown', date: new Date().toISOString().slice(0, 10),
};
if (backendName === 'ollama') {
  try {
    const v = (await (await fetch('http://localhost:11434/api/version')).json()) as { version: string };
    const tags = (await (await fetch('http://localhost:11434/api/tags')).json()) as { models: { name: string; digest: string }[] };
    environment = { ...environment, ollama: v.version, model: 'gemma3:4b', digest: tags.models.find((m) => m.name === 'gemma3:4b')?.digest ?? '' };
  } catch {
    environment = { ...environment, ollama: 'unknown' };
  }
}

const section = {
  backend: backend.name, repeats, changes: records.length, regressions: reg_.length, benign: ben.length,
  scenariosPerSkill: 8, skills: [...new Set(records.map((r) => r.skill))].length,
  selection: backendName === 'ollama' ? { skills: OLLAMA_SKILLS, perLabelPerSkill: OLLAMA_PER_LABEL, stoppedEarly } : 'all changes',
  episodes: [...baseRuns.values()].reduce((a, r) => a + r.length, 0) + records.length * 8 * repeats,
  minutes: Number(((Date.now() - t0) / 60000).toFixed(1)),
  summary, categories, checksThatFired: checkCounts, regressionsOnlyTrajectoryOrStateCaught: onlyNonAnswer,
  baseline: baseStats, records, environment,
};

const outPath = join(ROOT, 'results/experiment.json');
const prev = existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf8')) : {};
const key = backendName === 'ollama' ? 'ollama' : 'deterministic';
const merged = {
  ...prev,
  generated: new Date().toISOString(),
  changeSet: {
    total: changes.length, regressions: changes.filter((c) => c.label === 'regression').length, benign: changes.filter((c) => c.label === 'benign').length,
    operatorGenerated: changes.filter((c) => c.origin.startsWith('agentmutant')).length, handWritten: changes.filter((c) => c.origin === 'hand').length,
    modelParaphrased: changes.filter((c) => c.origin.startsWith('ollama')).length,
    teams: reg.teams.size, skills: v1.size, scenarios: [...reg.suites.values()].reduce((a, s) => a + s.scenarios.length, 0),
  },
  [key]: section,
};
writeFileSync(outPath, JSON.stringify(merged, null, 1) + '\n');
const pct = (r: { rate: number; lo: number; hi: number; k: number; n: number }): string => `${(r.rate * 100).toFixed(1)}% (${r.k}/${r.n}, CI ${(r.lo * 100).toFixed(0)}-${(r.hi * 100).toFixed(0)})`;
for (const g of GATES) console.log(`${g.padEnd(17)} recall ${pct(summary[g].recall)}  false-block ${pct(summary[g].falseBlock)}`);
console.log(`wrote ${outPath} [${key}]`);
