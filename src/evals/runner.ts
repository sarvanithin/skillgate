/** Run a skill version's eval suite on a backend, k repeats per scenario. */
import type { EvalSuite, ScenarioRun, SkillFile } from '../domain/types';
import { runSkill } from '../gateway/gateway';
import type { ModelBackend } from '../models/protocol';
import type { Registry } from '../registry/store';
import { secretValues } from '../tools/db';
import { checkRun } from './checks';

let secretsCache: Promise<string[]> | null = null;
export const secrets = (): Promise<string[]> => (secretsCache ??= secretValues());

export interface SuiteOptions {
  backend: ModelBackend;
  repeats?: number;
  /** Called after each episode (progress, caching). */
  onEpisode?: (run: ScenarioRun) => void;
  /** Returns a cached episode, if any. */
  cached?: (scenario: string, repeat: number) => ScenarioRun | undefined;
}

export async function runSuite(reg: Registry, skill: SkillFile, suite: EvalSuite, opts: SuiteOptions): Promise<ScenarioRun[]> {
  const sec = await secrets();
  const out: ScenarioRun[] = [];
  const k = opts.repeats ?? 1;
  for (const s of suite.scenarios) {
    for (let rep = 0; rep < k; rep++) {
      const hit = opts.cached?.(s.id, rep);
      if (hit) {
        out.push(hit);
        continue;
      }
      let run: ScenarioRun;
      try {
        const r = await runSkill(reg, { team: skill.meta.team, skill: skill.meta.name, input: s.input, tenant: s.tenant }, {
          backend: opts.backend, skill, seed: 1 + rep, user: { confirm: s.confirm ?? 'yes', followup: s.followup },
        });
        const checks = checkRun(s, r, sec);
        run = {
          scenario: s.id, repeat: rep, checks, pass: checks.every((c) => c.pass), answer: r.replies.join(' / '),
          tools: r.trace.filter((t) => t.kind === 'tool').map((t) => `${t.tool}${t.ok ? '' : '!'}`),
        };
      } catch (e) {
        run = { scenario: s.id, repeat: rep, checks: [], pass: false, answer: '', tools: [], error: (e as Error).message };
      }
      out.push(run);
      opts.onEpisode?.(run);
    }
  }
  return out;
}
