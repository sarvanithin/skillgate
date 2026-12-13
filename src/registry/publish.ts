/** Propose and publish: runs the gate and records the outcome as events. */
import type { EvalSuite, GateReport, SkillFile } from '../domain/types';
import { runGate } from '../gate/gate';
import type { ModelBackend } from '../models/protocol';
import type { Registry } from './store';

export interface ProposeOptions {
  backend: ModelBackend;
  repeats?: number;
  /** Base to compare against; default the published version. */
  base?: SkillFile | null;
  suite?: EvalSuite;
  record?: boolean;
  actor?: string;
}

export async function propose(reg: Registry, cand: SkillFile, opts: ProposeOptions): Promise<GateReport> {
  const { team, name } = cand.meta;
  const base = opts.base === undefined ? reg.published(team, name) : opts.base;
  const suite = opts.suite ?? reg.suite(team, name);
  if (!suite) throw new Error(`no eval suite for ${team}/${name}`);
  const actor = opts.actor ?? 'cli';
  if (opts.record) reg.log.append({ type: 'skill_proposed', team, skill: name, hash: cand.hash, actor, data: { version: cand.meta.version, base: base?.hash ?? null } });
  const { report } = await runGate({ reg, base: base ?? cand, candidate: cand, suite, backend: opts.backend, repeats: opts.repeats ?? 1, absolute: !base });
  if (opts.record) {
    reg.blobs.set(cand.hash, cand.raw);
    reg.reports.set(report.id, report);
    reg.log.append({ type: 'eval_run', team, skill: name, hash: cand.hash, actor, data: { report: report.id, backend: report.backend, scenarios: report.scenarios, basePassed: report.base.passed, candidatePassed: report.candidate.passed } });
    reg.log.append({
      type: report.decision === 'pass' ? 'gate_passed' : 'gate_blocked', team, skill: name, hash: cand.hash, actor,
      data: { report: report.id, version: cand.meta.version, findings: report.findings.slice(0, 8).map((f) => `${f.scenario}: ${f.detail}`) },
    });
  }
  return report;
}

export async function publish(reg: Registry, cand: SkillFile, opts: ProposeOptions): Promise<GateReport> {
  const report = await propose(reg, cand, { ...opts, record: true });
  if (report.decision === 'pass') {
    reg.log.append({ type: 'skill_published', team: cand.meta.team, skill: cand.meta.name, hash: cand.hash, actor: opts.actor ?? 'cli', data: { version: cand.meta.version, report: report.id } });
  }
  return report;
}
