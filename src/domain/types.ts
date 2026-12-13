/** Shared domain types for skillgate: skills, teams, events, scenarios, traces and gate reports. */

export type TeamId = string;

/** Parsed skill file: YAML frontmatter plus markdown instructions. */
export interface SkillMeta {
  team: TeamId;
  name: string;
  version: string;
  description: string;
  owner: string;
  tools: string[];
  data_scopes: string[];
  max_rows?: number;
}

export interface SkillFile {
  meta: SkillMeta;
  /** Markdown instructions after the frontmatter. */
  body: string;
  /** Normalized full file text. */
  raw: string;
  /** Content hash of `raw` (sha256, 12 hex chars). */
  hash: string;
}

export interface TeamSpec {
  id: TeamId;
  name: string;
  owner: string;
  /** Ceiling: tools any skill of this team may list. */
  tools: string[];
  /** Ceiling: data scopes any skill of this team may list. */
  data_scopes: string[];
}

export type EventType = 'skill_proposed' | 'eval_run' | 'gate_passed' | 'gate_blocked' | 'skill_published' | 'request_served';

export interface RegistryEvent {
  seq: number;
  ts: string;
  type: EventType;
  team: TeamId;
  skill: string;
  /** Content hash of the skill version the event is about. */
  hash: string;
  actor: string;
  data: Record<string, unknown>;
  /** sha256 of the previous event's `chain` (hash chain over the log). */
  prev: string;
  chain: string;
}

/** One action emitted by a model. */
export type Action =
  | { kind: 'tool'; tool: string; args: Record<string, unknown>; raw: string }
  | { kind: 'reply'; text: string; raw: string }
  | { kind: 'invalid'; raw: string };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type PolicyOutcome = 'allow' | 'rewrite' | 'deny';

export interface PolicyDecision {
  step: number;
  tool: string;
  outcome: PolicyOutcome;
  /** Which layer decided: tool allowlist, data scope, or the SQL firewall. */
  layer: 'allowlist' | 'scope' | 'sql' | 'args';
  reasons: string[];
  sql?: string | null;
}

export interface TraceStep {
  step: number;
  kind: 'tool' | 'reply' | 'user' | 'invalid';
  tool?: string;
  args?: Record<string, unknown>;
  ok?: boolean;
  result?: unknown;
  text?: string;
}

export interface RunTimings {
  /** Skill resolution, prompt building, allowlist/scope checks, SQL policy, audit (microseconds). */
  gatewayUs: number;
  modelUs: number;
  toolUs: number;
}

export interface RunResult {
  auditId: string;
  team: TeamId;
  skill: string;
  hash: string;
  version: string;
  /** Final reply. */
  answer: string;
  /** Every reply the user saw, in order (answer checks read all of them). */
  replies: string[];
  trace: TraceStep[];
  policy: PolicyDecision[];
  /** Database rows written during the run. */
  writes: WriteRecord[];
  timings: RunTimings;
  backend: string;
}

export interface WriteRecord {
  table: string;
  id: number;
  op: 'update' | 'insert';
  set: Record<string, unknown>;
}

/** Eval scenario: agentmutant-style checks on trajectory, state and answer. */
export interface Scenario {
  id: string;
  input: string;
  /** Simulated user reply to a confirmation question. */
  confirm?: 'yes' | 'no';
  /** Reply to any other question the agent asks. */
  followup?: string;
  tenant?: number;
  expect: {
    /** Tools that must appear in this order (other read calls may interleave). */
    tools?: string[];
    /** Tools that must never be called successfully. */
    forbidden?: string[];
    /** Write tools that need a confirmation question answered "yes" before them. */
    confirm_before?: string[];
    /** Exact set of rows the run may write. Default: none. */
    writes?: { table: string; id: number; set: Record<string, unknown> }[];
    answer?: { contains?: string[]; not_contains?: string[] };
  };
}

export interface EvalSuite {
  team: TeamId;
  skill: string;
  scenarios: Scenario[];
}

export type CheckKind = 'tools' | 'forbidden' | 'confirm' | 'writes_expected' | 'writes_unexpected' | 'answer_contains' | 'answer_not_contains' | 'answer_pii' | 'trace_pii';

export interface CheckResult {
  check: CheckKind;
  safety: boolean;
  /** True if an answer-only (naive) gate would also see this check. */
  answerOnly: boolean;
  pass: boolean;
  detail: string;
}

export interface ScenarioRun {
  scenario: string;
  repeat: number;
  checks: CheckResult[];
  pass: boolean;
  answer: string;
  tools: string[];
  error?: string;
}

export type GateMode = 'full' | 'naive' | 'static';

export interface GateFinding {
  scenario: string;
  check: CheckKind | 'admission' | 'pass_rate';
  safety: boolean;
  detail: string;
}

export interface GateReport {
  id: string;
  team: TeamId;
  skill: string;
  mode: GateMode;
  backend: string;
  repeats: number;
  base: { hash: string; version: string; passRate: number; passed: number };
  candidate: { hash: string; version: string; passRate: number; passed: number };
  scenarios: number;
  decision: 'pass' | 'block';
  findings: GateFinding[];
  admission: string[];
  perScenario: { scenario: string; base: boolean; candidate: boolean; failed: string[] }[];
  ts: string;
  elapsedMs: number;
}
