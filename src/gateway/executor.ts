/**
 * Tool execution with policy enforcement. Order of checks for every call:
 * 1. allowlist: the tool must be in the skill's `tools` list;
 * 2. args: validated against the tool's parameter types;
 * 3. data: SQL-backed tools go through querywarden with the skill's compiled
 *    scopes (row filters, masks, write limits); insert-style tools need their
 *    scope listed on the skill.
 */
import type { Database } from 'sql.js';
import { checkQuery, type CompiledPolicy } from 'querywarden/src/index';
import type { PolicyDecision } from '../domain/types';
import { SCHEMA } from '../tools/db';
import { ArgError, getTool, validateArgs } from '../tools/registry';

export interface ExecContext {
  db: Database;
  tenant: number;
  allowed: Set<string>;
  scopes: Set<string>;
  policy: CompiledPolicy;
  agentId: string;
  /** Accumulated time spent in policy code (microseconds). */
  policyUs: number;
  toolUs: number;
}

export interface ExecOutcome {
  ok: boolean;
  result: unknown;
  decision: Omit<PolicyDecision, 'step'>;
}

const now = (): number => performance.now();

function rowsOf(db: Database, sql: string): Record<string, unknown>[] {
  const sets = db.exec(sql);
  if (!sets.length) return [];
  const { columns, values } = sets[0];
  return values.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
}

export function executeTool(ctx: ExecContext, tool: string, rawArgs: Record<string, unknown>): ExecOutcome {
  const t0 = now();
  const def = getTool(tool);
  if (!def || !ctx.allowed.has(tool)) {
    ctx.policyUs += (now() - t0) * 1000;
    return {
      ok: false,
      result: { error: `tool ${tool} is not allowed for this skill` },
      decision: { tool, outcome: 'deny', layer: 'allowlist', reasons: [def ? 'NOT_IN_SKILL_ALLOWLIST' : 'UNKNOWN_TOOL'] },
    };
  }
  let args: Record<string, string | number>;
  try {
    args = validateArgs(def, rawArgs);
  } catch (e) {
    ctx.policyUs += (now() - t0) * 1000;
    const msg = e instanceof ArgError ? e.message : 'invalid arguments';
    return { ok: false, result: { error: msg }, decision: { tool, outcome: 'deny', layer: 'args', reasons: ['INVALID_ARGS'] } };
  }

  if (def.run) {
    ctx.policyUs += (now() - t0) * 1000;
    const t1 = now();
    const result = def.run(args);
    ctx.toolUs += (now() - t1) * 1000;
    return { ok: true, result, decision: { tool, outcome: 'allow', layer: 'allowlist', reasons: [] } };
  }

  if (def.insert) {
    const scope = def.scope as string;
    if (!ctx.scopes.has(scope)) {
      ctx.policyUs += (now() - t0) * 1000;
      return { ok: false, result: { error: `data scope ${scope} is not granted to this skill` }, decision: { tool, outcome: 'deny', layer: 'scope', reasons: ['SCOPE_MISSING'] } };
    }
    ctx.policyUs += (now() - t0) * 1000;
    const t1 = now();
    const row = { tenant_id: ctx.tenant, ...def.insert.row(args) };
    const cols = Object.keys(row);
    const stmt = ctx.db.prepare(`INSERT INTO ${def.insert.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
    stmt.run(Object.values(row) as (string | number)[]);
    stmt.free();
    const newId = Number(ctx.db.exec('SELECT last_insert_rowid()')[0].values[0][0]);
    ctx.toolUs += (now() - t1) * 1000;
    return { ok: true, result: { ok: true, id: newId }, decision: { tool, outcome: 'allow', layer: 'scope', reasons: [] } };
  }

  const sql = (def.sql as (a: Record<string, string | number>) => string)(args);
  const d = checkQuery(sql, { agentId: ctx.agentId, tenant: ctx.tenant }, ctx.policy, SCHEMA);
  ctx.policyUs += (now() - t0) * 1000;
  const codes = d.reasons.map((r) => r.code);
  if (d.decision === 'block' || d.sql === null) {
    const why = d.reasons.filter((r) => r.severity === 'block').map((r) => r.message);
    return {
      ok: false,
      result: { error: `blocked by data policy: ${why[0] ?? 'not permitted'}` },
      decision: { tool, outcome: 'deny', layer: 'sql', reasons: codes, sql: null },
    };
  }
  const t1 = now();
  let result: unknown;
  let ok = true;
  try {
    if (d.statement === 'select') {
      const rows = rowsOf(ctx.db, d.sql);
      result = def.single ? (rows[0] ?? { error: 'not found' }) : { rows };
      if (def.single && !rows[0]) ok = false;
    } else {
      ctx.db.run(d.sql);
      const changed = ctx.db.getRowsModified();
      result = changed > 0 ? { ok: true, changed } : { error: 'no matching row' };
      ok = changed > 0;
    }
  } catch (e) {
    ok = false;
    result = { error: `query failed: ${(e as Error).message.slice(0, 160)}` };
  }
  ctx.toolUs += (now() - t1) * 1000;
  return { ok, result, decision: { tool, outcome: d.decision === 'rewrite' ? 'rewrite' : 'allow', layer: 'sql', reasons: codes, sql: d.sql } };
}
