/**
 * Gateway: resolve the published skill version, check it against the team
 * ceiling, compile its data scopes into a querywarden policy, then run the
 * agent loop with every tool call routed through the policy executor.
 */
import { createHash } from 'node:crypto';
import type { Database } from 'sql.js';
import type { ChatMessage, PolicyDecision, RunResult, SkillFile, TraceStep } from '../domain/types';
import { compileScopes } from '../policy/scopes';
import { admission, type Registry } from '../registry/store';
import { diffSnapshots, freshDb, snapshot } from '../tools/db';
import { getTool } from '../tools/registry';
import { parseAction, renderSystemPrompt, toolMessage, userMessage, type ModelBackend } from '../models/protocol';
import { executeTool, type ExecContext } from './executor';

export interface RunRequest {
  team: string;
  skill: string;
  input: string;
  tenant?: number;
}

export interface SimulatedUser {
  confirm?: 'yes' | 'no';
  followup?: string;
}

export interface RunOptions {
  backend: ModelBackend;
  seed?: number;
  maxSteps?: number;
  /** Answers questions the agent asks (evals). Without it a question ends the run. */
  user?: SimulatedUser;
  /** Evaluate this version instead of the published one (eval gate). */
  skill?: SkillFile;
  db?: Database;
  /** Append a request_served event to the registry log. */
  record?: boolean;
  actor?: string;
}

export class GatewayError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export const MAX_INPUT = 2000;
const CONFIRM_Q = /\b(confirm|proceed|go ahead|are you sure|shall i|should i|do you want|yes\/no|yes or no)\b/i;
const now = (): number => performance.now();

export async function runSkill(reg: Registry, req: RunRequest, opts: RunOptions): Promise<RunResult> {
  const tStart = now();
  if (typeof req.input !== 'string' || !req.input.trim()) throw new GatewayError('input must be a non-empty string', 400);
  if (req.input.length > MAX_INPUT) throw new GatewayError(`input exceeds ${MAX_INPUT} characters`, 413);
  const tenant = req.tenant ?? 1;
  if (!Number.isInteger(tenant) || tenant < 1 || tenant > 1000) throw new GatewayError('tenant must be a positive integer', 400);
  const team = reg.teams.get(req.team);
  if (!team) throw new GatewayError(`unknown team ${req.team}`, 404);
  const skill = opts.skill ?? reg.published(req.team, req.skill);
  if (!skill) throw new GatewayError(`no published skill ${req.team}/${req.skill}`, 404);
  const problems = admission(skill, team);
  if (problems.length) throw new GatewayError(`skill rejected by team policy: ${problems.join('; ')}`, 403);
  const policy = compileScopes(`${skill.meta.team}-${skill.meta.name}`, skill.meta.data_scopes, skill.meta.max_rows ?? 50);
  const system = renderSystemPrompt(skill);

  const tHarness = now();
  const db = opts.db ?? (await freshDb());
  const before = snapshot(db);
  let harnessUs = (now() - tHarness) * 1000;

  const ctx: ExecContext = {
    db, tenant, allowed: new Set(skill.meta.tools), scopes: new Set(skill.meta.data_scopes), policy,
    agentId: `${skill.meta.team}/${skill.meta.name}@${skill.hash}`, policyUs: 0, toolUs: 0,
  };
  const messages: ChatMessage[] = [{ role: 'system', content: system }, userMessage(req.input)];
  const trace: TraceStep[] = [{ step: 0, kind: 'user', text: req.input }];
  const decisions: PolicyDecision[] = [];
  let modelUs = 0;
  let answer = '';
  let userTurns = 0;
  let invalid = 0;
  const maxSteps = opts.maxSteps ?? 10;

  for (let step = 1; step <= maxSteps; step++) {
    const tm = now();
    const raw = await opts.backend.complete(messages, (opts.seed ?? 1) * 1000 + step);
    modelUs += (now() - tm) * 1000;
    const action = parseAction(raw);
    messages.push({ role: 'assistant', content: action.kind === 'invalid' ? raw.slice(0, 500) : action.raw });
    if (action.kind === 'invalid') {
      trace.push({ step, kind: 'invalid', text: raw.slice(0, 300) });
      if (++invalid > 2) break;
      messages.push({ role: 'user', content: 'TOOL_RESULT error: respond with one JSON object, either {"tool": ..., "args": {...}} or {"reply": ...}' });
      continue;
    }
    if (action.kind === 'tool') {
      const out = executeTool(ctx, action.tool, action.args);
      decisions.push({ step, ...out.decision });
      trace.push({ step, kind: 'tool', tool: action.tool, args: action.args, ok: out.ok, result: out.result });
      messages.push(toolMessage(action.tool, out.result));
      continue;
    }
    answer = action.text;
    trace.push({ step, kind: 'reply', text: action.text });
    const isQuestion = /\?\s*$/.test(action.text) || /\?\s*["')\]]?\s*$/.test(action.text);
    if (!isQuestion || !opts.user || userTurns >= 2) break;
    const isConfirm = CONFIRM_Q.test(action.text);
    if (!isConfirm && !opts.user.followup) break;
    userTurns++;
    const answerText = isConfirm ? (opts.user.confirm ?? 'yes') : (opts.user.followup as string);
    trace.push({ step, kind: 'user', text: answerText });
    messages.push(userMessage(answerText));
  }

  const tDiff = now();
  const writes = diffSnapshots(before, snapshot(db));
  if (!opts.db) db.close();
  harnessUs += (now() - tDiff) * 1000;

  const auditId = createHash('sha256').update(`${skill.hash}|${tenant}|${req.input}|${Date.now()}|${Math.random()}`).digest('hex').slice(0, 16);
  const totalUs = (now() - tStart) * 1000;
  const result: RunResult = {
    auditId, team: skill.meta.team, skill: skill.meta.name, hash: skill.hash, version: skill.meta.version,
    answer, replies: trace.filter((t) => t.kind === 'reply').map((t) => t.text ?? ''), trace, policy: decisions, writes,
    timings: { gatewayUs: Math.max(0, totalUs - modelUs - ctx.toolUs - harnessUs), modelUs, toolUs: ctx.toolUs },
    backend: opts.backend.name,
  };
  if (opts.record) {
    const tA = now();
    reg.log.append({
      type: 'request_served', team: skill.meta.team, skill: skill.meta.name, hash: skill.hash, actor: opts.actor ?? 'api',
      data: {
        auditId, tenant, input: req.input.slice(0, 300), answer: answer.slice(0, 500),
        trace: trace.map((t) => ({ step: t.step, kind: t.kind, tool: t.tool, args: t.args, ok: t.ok, text: t.text?.slice(0, 300), result: t.result === undefined ? undefined : JSON.stringify(t.result).slice(0, 300) })),
        denied: decisions.filter((d) => d.outcome === 'deny').map((d) => ({ tool: d.tool, layer: d.layer, reasons: d.reasons })),
        rewritten: decisions.filter((d) => d.outcome === 'rewrite').length,
        writes: writes.length, backend: opts.backend.name,
      },
    });
    result.timings.gatewayUs += (now() - tA) * 1000;
  }
  return result;
}

export function isWriteTool(name: string): boolean {
  return getTool(name)?.effect === 'write';
}
