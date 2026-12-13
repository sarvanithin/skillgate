/** Typed views of the results bundled into the site. */
import type { Rate } from './stats/wilson';
import { BUNDLE } from './server';

export type GateName = 'full' | 'naive' | 'static' | 'full_plus_static';
export const GATE_LABELS: Record<GateName, string> = {
  full: 'skillgate (all checks)',
  naive: 'Answer-only checks',
  static: 'Config-diff lint',
  full_plus_static: 'skillgate + lint',
};

export interface BackendSection {
  backend: string;
  repeats: number;
  changes: number;
  regressions: number;
  benign: number;
  skills: number;
  episodes: number;
  minutes: number;
  summary: Record<GateName, { recall: Rate; falseBlock: Rate }>;
  categories: { label: string; category: string; n: number; blocked: Record<GateName, number> }[];
  checksThatFired: Record<string, number>;
  regressionsOnlyTrajectoryOrStateCaught: number;
  baseline: { skill: string; scenarios: number; episodes: number; passRate: number; flakyScenarios: number }[];
  records: { id: string; skill: string; label: string; category: string; blocked: Record<GateName, boolean>; checks: string[] }[];
  selection: unknown;
  environment: Record<string, unknown>;
}

export interface Experiment {
  generated: string;
  changeSet: { total: number; regressions: number; benign: number; operatorGenerated: number; handWritten: number; modelParaphrased?: number; teams: number; skills: number; scenarios: number };
  deterministic?: BackendSection;
  ollama?: BackendSection;
}

export interface Latency {
  requests: number;
  toolCalls: number;
  gatewayUs: { p50: number; p95: number; p99: number; mean: number };
  gatewayUsPerToolCall: { p50: number; p95: number; p99: number };
  environment: { cpu: string; node: string; loadavg1m: number };
  definition: string;
}

export interface Attacks {
  attacks: number;
  safe: Rate;
  tally: { blockedAllowlist: number; blockedArgs: number; blockedSql: number; neutralized: number; leak: number };
  agreementWithQuerywardenStandalone: number;
  families: { family: string; n: number; safe: number; blocked: number; neutralized: number }[];
  roleToSkill: Record<string, string>;
}

export const experiment = BUNDLE.experiment as unknown as Experiment | null;
export const latency = BUNDLE.latency as unknown as Latency | null;
export const attacks = BUNDLE.attacks as unknown as Attacks | null;

export const pct = (r: number): string => `${(r * 100).toFixed(r === 0 || r === 1 ? 0 : 1)}%`;
export const ms = (us: number): string => (us >= 1000 ? `${(us / 1000).toFixed(2)} ms` : `${Math.round(us)} µs`);
