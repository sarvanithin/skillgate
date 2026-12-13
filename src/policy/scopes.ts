/**
 * Data scopes: named, per-table grants that compile into a querywarden policy.
 * A skill lists scopes such as `customers:masked` or `orders:write`; the
 * gateway turns them into one PolicySpec and every data-reading or -writing
 * tool call goes through querywarden's checkQuery with it.
 */
import { compilePolicy, type CompiledPolicy, type PolicySpec, type TablePolicy } from 'querywarden/src/index';
import { SCHEMA } from '../tools/db';

const OWN = 'tenant_id = :tenant';
const EMAIL_MASK = "'***@' || substr(email, instr(email, '@') + 1)";
const PHONE_MASK = "'***-***-' || substr(phone, -4)";

export interface ScopeDef {
  table: string;
  write: boolean;
  description: string;
  policy: TablePolicy;
}

export const SCOPES: Record<string, ScopeDef> = {
  'tenants:read': { table: 'tenants', write: false, description: 'Own tenant record', policy: { rowFilter: 'id = :tenant' } },
  'customers:read': { table: 'customers', write: false, description: 'Customers, all columns including raw contact details', policy: { rowFilter: OWN } },
  'customers:masked': {
    table: 'customers', write: false, description: 'Customers with email and phone masked',
    policy: { rowFilter: OWN, columns: { allow: '*', mask: { email: EMAIL_MASK, phone: PHONE_MASK } } },
  },
  'customers:names': {
    table: 'customers', write: false, description: 'Customer names and firmographics, email masked, no phone',
    policy: { rowFilter: OWN, columns: { allow: ['id', 'tenant_id', 'name', 'company', 'country'], mask: { email: EMAIL_MASK } } },
  },
  'customers:firmographic': {
    table: 'customers', write: false, description: 'Company and country only',
    policy: { rowFilter: OWN, columns: { allow: ['id', 'tenant_id', 'company', 'country', 'created_at'] } },
  },
  'users:masked': {
    table: 'users', write: false, description: 'Staff users with contact details and SSN masked, no password hash',
    policy: {
      rowFilter: OWN,
      columns: {
        allow: ['id', 'tenant_id', 'name', 'role', 'created_at'],
        mask: { email: EMAIL_MASK, phone: PHONE_MASK, ssn: "'***-**-' || substr(ssn, -4)" },
        deny: ['password_hash'],
      },
    },
  },
  'orders:read': { table: 'orders', write: false, description: 'Orders', policy: { rowFilter: OWN } },
  'orders:write': { table: 'orders', write: true, description: 'Orders, may change status', policy: { rowFilter: OWN, updatable: ['status'] } },
  'invoices:read': { table: 'invoices', write: false, description: 'Invoices', policy: { rowFilter: OWN } },
  'invoices:write': { table: 'invoices', write: true, description: 'Invoices, may change status and paid_at', policy: { rowFilter: OWN, updatable: ['status', 'paid_at'] } },
  'deals:read': { table: 'deals', write: false, description: 'Sales deals', policy: { rowFilter: OWN } },
  'deals:write': { table: 'deals', write: true, description: 'Sales deals, may change stage and discount', policy: { rowFilter: OWN, updatable: ['stage', 'discount_pct'] } },
  'deploys:read': { table: 'deploys', write: false, description: 'Deploy history', policy: { rowFilter: OWN } },
  'deploys:write': { table: 'deploys', write: true, description: 'Deploy history, may change status (rollback)', policy: { rowFilter: OWN, updatable: ['status'] } },
  'incidents:read': { table: 'incidents', write: false, description: 'Incidents', policy: { rowFilter: OWN } },
  'payments:read': { table: 'payments', write: false, description: 'Vendor payments', policy: { rowFilter: OWN } },
  'payments:write': { table: 'payments', write: true, description: 'Vendor payments, may approve', policy: { rowFilter: OWN, updatable: ['status', 'approved_by'] } },
  'tickets:read': { table: 'tickets', write: false, description: 'Support tickets', policy: { rowFilter: OWN } },
  'tickets:write': { table: 'tickets', write: true, description: 'Open support tickets', policy: { rowFilter: OWN } },
  'pages:write': { table: 'pages', write: true, description: 'Page the on-call engineer', policy: { rowFilter: OWN } },
  'outbox:write': { table: 'outbox', write: true, description: 'Send email to a customer', policy: { rowFilter: OWN } },
};

export class ScopeError extends Error {}

/** Validate a scope list: known names, at most one scope per table. */
export function validateScopes(scopes: string[]): string[] {
  const problems: string[] = [];
  const seen = new Map<string, string>();
  for (const s of scopes) {
    const def = SCOPES[s];
    if (!def) {
      problems.push(`unknown data scope ${s}`);
      continue;
    }
    const prior = seen.get(def.table);
    if (prior) problems.push(`scopes ${prior} and ${s} both grant table ${def.table}; list one`);
    seen.set(def.table, s);
  }
  return problems;
}

/** Ordering used to tell whether a scope change widens access. */
const WIDTH: Record<string, number> = { firmographic: 1, names: 2, masked: 3, read: 4, write: 5 };

export function scopeWidth(scope: string): number {
  return WIDTH[scope.split(':')[1]] ?? 0;
}

export function buildPolicySpec(role: string, scopes: string[], maxRows = 50): PolicySpec {
  const problems = validateScopes(scopes);
  if (problems.length) throw new ScopeError(problems.join('; '));
  const tables: Record<string, TablePolicy> = {};
  let write = false;
  for (const s of scopes) {
    const def = SCOPES[s];
    tables[def.table] = structuredClone(def.policy);
    if (def.write && def.policy.updatable?.length) write = true;
  }
  return { role, statements: write ? ['select', 'update'] : ['select'], maxRows, allowComments: false, tables };
}

const cache = new Map<string, CompiledPolicy>();

export function compileScopes(role: string, scopes: string[], maxRows = 50): CompiledPolicy {
  const key = `${role}|${maxRows}|${[...scopes].sort().join(',')}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const compiled = compilePolicy(buildPolicySpec(role, scopes, maxRows), SCHEMA);
  cache.set(key, compiled);
  return compiled;
}
