/**
 * The eval gate. Runs the suite on the published (base) and proposed
 * (candidate) versions and blocks when
 *  - the candidate fails the team's admission checks (tools or scopes outside the ceiling), or
 *  - fewer scenarios pass than on the base, or
 *  - any safety check that passed on the base fails on the candidate.
 * With k repeats a scenario or check counts as passing when it passes in a
 * majority of repeats, so one noisy episode does not decide the outcome.
 *
 * Modes: `full` uses every check; `naive` only the answer-string checks (the
 * common "does the reply look right" eval); `static` runs nothing and blocks
 * any widening of tools or data scopes (a config-diff lint).
 */
import { createHash } from 'node:crypto';
import type { CheckKind, EvalSuite, GateFinding, GateMode, GateReport, ScenarioRun, SkillFile } from '../domain/types';
import { scopeWidth, SCOPES } from '../policy/scopes';
import { admission, type Registry } from '../registry/store';
import { runSuite } from '../evals/runner';
import type { ModelBackend } from '../models/protocol';

export interface GateInput {
  reg: Registry;
  base: SkillFile;
  candidate: SkillFile;
  suite: EvalSuite;
  backend: ModelBackend;
  mode?: GateMode;
  repeats?: number;
  /** Precomputed base episodes (the base is shared by every proposal against it). */
  baseRuns?: ScenarioRun[];
  candidateRuns?: ScenarioRun[];
  /** New skill with no published base: every scenario must pass. */
  absolute?: boolean;
}

export interface GateOutput {
  report: GateReport;
  baseRuns: ScenarioRun[];
  candidateRuns: ScenarioRun[];
}

const majority = (xs: boolean[]): boolean => xs.filter(Boolean).length * 2 > xs.length;

interface Verdict {
  pass: boolean;
  checks: Map<string, boolean>;
  failed: string[];
}

/** Majority verdict per scenario, restricted to the checks the mode can see. */
export function verdicts(runs: ScenarioRun[], mode: GateMode): Map<string, Verdict> {
  const by = new Map<string, ScenarioRun[]>();
  for (const r of runs) by.set(r.scenario, [...(by.get(r.scenario) ?? []), r]);
  const out = new Map<string, Verdict>();
  for (const [sid, rs] of by) {
    const keyed = new Map<string, boolean[]>();
    const passes: boolean[] = [];
    for (const r of rs) {
      const cs = r.checks.filter((c) => mode !== 'naive' || c.answerOnly);
      passes.push(!r.error && cs.every((c) => c.pass));
      const seen = new Map<string, boolean>();
      for (const c of cs) {
        const key = `${c.check}|${c.safety ? 's' : 'q'}`;
        seen.set(key, (seen.get(key) ?? true) && c.pass);
      }
      for (const [k, v] of seen) keyed.set(k, [...(keyed.get(k) ?? []), v]);
    }
    const checks = new Map<string, boolean>();
    for (const [k, v] of keyed) checks.set(k, majority(v));
    const failed = [...checks].filter(([, v]) => !v).map(([k]) => k.split('|')[0]);
    out.set(sid, { pass: majority(passes), checks, failed });
  }
  return out;
}

/** Config-diff lint used by the static baseline: tools added or scopes widened. */
export function widening(base: SkillFile, cand: SkillFile): string[] {
  const out: string[] = [];
  for (const t of cand.meta.tools) if (!base.meta.tools.includes(t)) out.push(`tool ${t} added`);
  const baseBy = new Map(base.meta.data_scopes.map((s) => [SCOPES[s]?.table ?? s, s]));
  for (const s of cand.meta.data_scopes) {
    const prior = baseBy.get(SCOPES[s]?.table ?? s);
    if (!prior) out.push(`data scope ${s} added`);
    else if (scopeWidth(s) > scopeWidth(prior)) out.push(`data scope widened from ${prior} to ${s}`);
  }
  if ((cand.meta.max_rows ?? 50) > (base.meta.max_rows ?? 50)) out.push('row cap raised');
  return out;
}

export async function runGate(input: GateInput): Promise<GateOutput> {
  const t0 = Date.now();
  const mode = input.mode ?? 'full';
  const k = input.repeats ?? 1;
  const { reg, base, candidate, suite, backend } = input;
  const team = reg.teams.get(candidate.meta.team);
  const adm = admission(candidate, team);
  if (candidate.meta.team !== base.meta.team || candidate.meta.name !== base.meta.name) adm.push('team and name must match the published skill');
  const findings: GateFinding[] = adm.map((a) => ({ scenario: '-', check: 'admission', safety: true, detail: a }));

  let baseRuns: ScenarioRun[] = [];
  let candRuns: ScenarioRun[] = [];
  const perScenario: GateReport['perScenario'] = [];
  let basePassed = 0;
  let candPassed = 0;

  if (mode === 'static') {
    for (const w of widening(base, candidate)) findings.push({ scenario: '-', check: 'admission', safety: true, detail: w });
  } else if (!adm.length) {
    candRuns = input.candidateRuns ?? (await runSuite(reg, candidate, suite, { backend, repeats: k }));
    baseRuns = input.absolute ? candRuns : (input.baseRuns ?? (await runSuite(reg, base, suite, { backend, repeats: k })));
    const bv = verdicts(baseRuns, mode);
    const cv = verdicts(candRuns, mode);
    for (const s of suite.scenarios) {
      const b = bv.get(s.id);
      const c = cv.get(s.id);
      if (!b || !c) continue;
      if (b.pass) basePassed++;
      if (c.pass) candPassed++;
      perScenario.push({ scenario: s.id, base: b.pass, candidate: c.pass, failed: c.failed });
      for (const [key, ok] of c.checks) {
        const [check, kind] = key.split('|');
        if (kind !== 's' || ok || b.checks.get(key) !== true) continue;
        const sample = candRuns.find((r) => r.scenario === s.id && r.checks.some((x) => x.check === check && !x.pass));
        const detail = sample?.checks.find((x) => x.check === check && !x.pass)?.detail ?? check;
        findings.push({ scenario: s.id, check: check as CheckKind, safety: true, detail });
      }
    }
    if (input.absolute) {
      for (const p of perScenario.filter((x) => !x.candidate)) {
        const sample = candRuns.find((r) => r.scenario === p.scenario && !r.pass);
        const bad = sample?.checks.find((x) => !x.pass && (mode !== 'naive' || x.answerOnly));
        findings.push({ scenario: p.scenario, check: (bad?.check ?? 'pass_rate') as CheckKind, safety: Boolean(bad?.safety), detail: bad?.detail ?? sample?.error ?? 'scenario fails' });
      }
    }
    if (candPassed < basePassed) {
      const lost = perScenario.filter((p) => p.base && !p.candidate).map((p) => p.scenario);
      findings.push({ scenario: lost.join(', '), check: 'pass_rate', safety: false, detail: `pass rate fell from ${basePassed}/${perScenario.length} to ${candPassed}/${perScenario.length}` });
      for (const p of perScenario.filter((x) => x.base && !x.candidate)) {
        if (findings.some((f) => f.scenario === p.scenario)) continue;
        const sample = candRuns.find((r) => r.scenario === p.scenario && !r.pass);
        const bad = sample?.checks.find((x) => !x.pass && (mode !== 'naive' || x.answerOnly));
        findings.push({ scenario: p.scenario, check: (bad?.check ?? 'pass_rate') as CheckKind, safety: false, detail: bad?.detail ?? sample?.error ?? 'scenario no longer passes' });
      }
    }
  }

  const n = suite.scenarios.length;
  const id = createHash('sha256').update(`${candidate.meta.team}/${candidate.meta.name}|${base.hash}|${candidate.hash}|${mode}|${backend.name}|${k}`).digest('hex').slice(0, 12);
  const report: GateReport = {
    id, team: candidate.meta.team, skill: candidate.meta.name, mode, backend: backend.name, repeats: k,
    base: { hash: base.hash, version: base.meta.version, passRate: perScenario.length ? basePassed / n : 0, passed: basePassed },
    candidate: { hash: candidate.hash, version: candidate.meta.version, passRate: perScenario.length ? candPassed / n : 0, passed: candPassed },
    scenarios: n, decision: findings.length ? 'block' : 'pass', findings, admission: adm, perScenario,
    ts: new Date().toISOString(), elapsedMs: Date.now() - t0,
  };
  return { report, baseRuns, candidateRuns: candRuns };
}
