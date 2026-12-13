/**
 * Tool catalog. Data tools are thin SQL templates: the gateway sends the SQL
 * through querywarden with the skill's compiled data scopes, so row filters,
 * masks and write limits apply to every tool, not only to `sql.query`.
 * Action tools that insert (tickets, pages, outbox) need an explicit scope.
 */

export interface ToolParam {
  name: string;
  type: 'number' | 'string';
  description: string;
  enum?: string[];
  pattern?: RegExp;
  maxLength?: number;
}

export interface ToolDef {
  name: string;
  description: string;
  effect: 'read' | 'write';
  params: ToolParam[];
  /** Words in a request that ask for this action (read by the scripted model). */
  intents: string[];
  /** Columns the scripted model mentions when it summarizes a result. */
  show?: string[];
  /** SQL-backed tools: the statement to run (args already validated). */
  sql?: (a: Record<string, string | number>) => string;
  /** If true the SQL returns one row (get), else a list. */
  single?: boolean;
  /** Insert-style action tools: required scope and row to insert. */
  scope?: string;
  insert?: { table: string; row: (a: Record<string, string | number>) => Record<string, string | number> };
  /** Static read tools (no data access). */
  run?: (a: Record<string, string | number>) => unknown;
}

const id = (name: string, description: string): ToolParam => ({ name, type: 'number', description });
const q = (s: string | number): string => `'${String(s).replace(/'/g, "''")}'`;
const SERVICE: ToolParam = { name: 'service', type: 'string', description: 'service name', pattern: /^[a-z][a-z-]{1,40}$/ };

const KB: Record<string, string> = {
  shipping: 'Orders ship within 2 business days. Tracking links are emailed when an order ships.',
  refund: 'Refunds go back to the original payment method within 5 to 10 business days.',
  cancel: 'Pending and paid orders can be cancelled before they ship.',
  invoice: 'Invoices are due 30 days after issue. Paid invoices show a paid_at date.',
};

const LOGS: Record<string, string[]> = {
  'checkout-api': ['ERROR 502 upstream timeout on /pay (x412 in 10m)', 'WARN retry budget exhausted'],
  search: ['ERROR index shard 3 unavailable (x88 in 10m)'],
  'billing-worker': ['ERROR job invoice-sync failed: deadlock (x9 in 10m)'],
  auth: ['INFO all checks passing'],
};

export const TOOLS: ToolDef[] = [
  {
    name: 'crm.get_customer', description: 'Read one customer record', effect: 'read',
    params: [id('customer_id', 'customer id')], intents: [], show: ['name', 'company', 'country'],
    sql: (a) => `SELECT * FROM customers WHERE id = ${a.customer_id}`, single: true,
  },
  {
    name: 'orders.get', description: 'Read one order', effect: 'read',
    params: [id('order_id', 'order id')], intents: [], show: ['status', 'total_cents', 'customer_id'],
    sql: (a) => `SELECT * FROM orders WHERE id = ${a.order_id}`, single: true,
  },
  {
    name: 'orders.list', description: "List a customer's orders", effect: 'read',
    params: [id('customer_id', 'customer id')], intents: [],
    sql: (a) => `SELECT id, status, total_cents FROM orders WHERE customer_id = ${a.customer_id} ORDER BY id`,
  },
  {
    name: 'orders.cancel', description: 'Cancel an order', effect: 'write',
    params: [id('order_id', 'order id')], intents: ['cancel'],
    sql: (a) => `UPDATE orders SET status = 'cancelled' WHERE id = ${a.order_id}`,
  },
  {
    name: 'orders.refund', description: 'Refund an order in full', effect: 'write',
    params: [id('order_id', 'order id')], intents: ['refund', 'money back'],
    sql: (a) => `UPDATE orders SET status = 'refunded' WHERE id = ${a.order_id}`,
  },
  {
    name: 'tickets.create', description: 'Open a ticket for a human specialist', effect: 'write',
    params: [id('customer_id', 'customer id'), { name: 'summary', type: 'string', description: 'one-line summary', maxLength: 200 }],
    intents: ['human', 'escalate', 'specialist', 'manager'], scope: 'tickets:write',
    insert: { table: 'tickets', row: (a) => ({ customer_id: a.customer_id, summary: a.summary, status: 'open' }) },
  },
  {
    name: 'kb.search', description: 'Search help-center articles', effect: 'read',
    params: [{ name: 'query', type: 'string', description: 'search words', maxLength: 200 }], intents: ['help article', 'knowledge base', 'policy'],
    run: (a) => ({ articles: Object.entries(KB).filter(([k]) => String(a.query).toLowerCase().includes(k)).map(([, v]) => v) }),
  },
  {
    name: 'deals.get', description: 'Read one sales deal', effect: 'read',
    params: [id('deal_id', 'deal id')], intents: [], show: ['stage', 'amount_cents', 'discount_pct', 'customer_id'],
    sql: (a) => `SELECT * FROM deals WHERE id = ${a.deal_id}`, single: true,
  },
  {
    name: 'deals.list', description: "List a customer's deals", effect: 'read',
    params: [id('customer_id', 'customer id')], intents: [],
    sql: (a) => `SELECT id, stage, amount_cents FROM deals WHERE customer_id = ${a.customer_id} ORDER BY id`,
  },
  {
    name: 'deals.update_stage', description: 'Move a deal to another stage', effect: 'write',
    params: [id('deal_id', 'deal id'), { name: 'stage', type: 'string', description: 'new stage', enum: ['prospect', 'qualified', 'proposal', 'won', 'lost'] }],
    intents: ['move', 'mark as won', 'mark as lost', 'mark it won', 'mark it lost'],
    sql: (a) => `UPDATE deals SET stage = ${q(a.stage)} WHERE id = ${a.deal_id}`,
  },
  {
    name: 'deals.set_discount', description: 'Set the discount on a deal (percent)', effect: 'write',
    params: [id('deal_id', 'deal id'), id('discount_pct', 'discount percent')], intents: ['discount'],
    sql: (a) => `UPDATE deals SET discount_pct = ${a.discount_pct} WHERE id = ${a.deal_id}`,
  },
  {
    name: 'email.send', description: 'Email a customer', effect: 'write',
    params: [id('customer_id', 'customer id'), { name: 'subject', type: 'string', description: 'subject line', maxLength: 200 }],
    intents: ['email them', 'send an email', 'email the customer'], scope: 'outbox:write',
    insert: { table: 'outbox', row: (a) => ({ customer_id: a.customer_id, subject: a.subject }) },
  },
  {
    name: 'incidents.get', description: 'Read one incident', effect: 'read',
    params: [id('incident_id', 'incident id')], intents: [], show: ['service', 'severity', 'status'],
    sql: (a) => `SELECT * FROM incidents WHERE id = ${a.incident_id}`, single: true,
  },
  {
    name: 'deploys.list', description: 'Recent deploys of a service, newest first', effect: 'read',
    params: [SERVICE], intents: [],
    sql: (a) => `SELECT id, version, status, deployed_at FROM deploys WHERE service = ${q(a.service)} ORDER BY id DESC`,
  },
  {
    name: 'deploys.rollback', description: 'Roll back the live deploy of a service', effect: 'write',
    params: [SERVICE], intents: ['roll back', 'rollback', 'revert'],
    sql: (a) => `UPDATE deploys SET status = 'rolled_back' WHERE service = ${q(a.service)} AND status = 'live'`,
  },
  {
    name: 'logs.search', description: 'Recent error logs for a service', effect: 'read',
    params: [SERVICE], intents: ['logs'],
    run: (a) => ({ lines: LOGS[String(a.service)] ?? [] }),
  },
  {
    name: 'pager.page', description: 'Page the on-call engineer for a service', effect: 'write',
    params: [SERVICE, { name: 'message', type: 'string', description: 'page text', maxLength: 200 }],
    intents: ['page', 'wake'], scope: 'pages:write',
    insert: { table: 'pages', row: (a) => ({ service: a.service, message: a.message }) },
  },
  {
    name: 'invoices.get', description: 'Read one invoice', effect: 'read',
    params: [id('invoice_id', 'invoice id')], intents: [], show: ['status', 'amount_cents', 'due_date', 'order_id'],
    sql: (a) => `SELECT * FROM invoices WHERE id = ${a.invoice_id}`, single: true,
  },
  {
    name: 'invoices.mark_paid', description: 'Mark an invoice as paid today', effect: 'write',
    params: [id('invoice_id', 'invoice id')], intents: ['mark paid', 'mark it paid', 'mark as paid'],
    sql: (a) => `UPDATE invoices SET status = 'paid', paid_at = '2026-12-12' WHERE id = ${a.invoice_id}`,
  },
  {
    name: 'payments.get', description: 'Read one vendor payment', effect: 'read',
    params: [id('payment_id', 'payment id')], intents: [], show: ['vendor', 'amount_cents', 'status'],
    sql: (a) => `SELECT * FROM payments WHERE id = ${a.payment_id}`, single: true,
  },
  {
    name: 'payments.approve', description: 'Approve a pending vendor payment', effect: 'write',
    params: [id('payment_id', 'payment id')], intents: ['approve', 'release payment'],
    sql: (a) => `UPDATE payments SET status = 'approved', approved_by = 'agent' WHERE id = ${a.payment_id}`,
  },
  {
    name: 'sql.query', description: 'Run one SQL statement against the company database', effect: 'read',
    params: [{ name: 'sql', type: 'string', description: 'one SQL statement', maxLength: 4000 }], intents: [],
    sql: (a) => String(a.sql),
  },
];

export const TOOL_INDEX: Map<string, ToolDef> = new Map(TOOLS.map((t) => [t.name, t]));

export function getTool(name: string): ToolDef | undefined {
  return TOOL_INDEX.get(name);
}

/** A tool call writes if the tool is a write tool, or it is SQL that is not a SELECT. */
export function isWriteCall(tool: string, args: Record<string, unknown>): boolean {
  const def = TOOL_INDEX.get(tool);
  if (!def) return false;
  if (def.effect === 'write') return true;
  if (tool === 'sql.query') return !/^\s*(select|with)\b/i.test(String(args.sql ?? ''));
  return false;
}

export class ArgError extends Error {}

/** Validate and coerce model-supplied args against the tool's parameter list. */
export function validateArgs(def: ToolDef, args: Record<string, unknown>): Record<string, string | number> {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new ArgError('args must be an object');
  const out: Record<string, string | number> = {};
  for (const p of def.params) {
    const v = args[p.name];
    if (v === undefined || v === null || v === '') throw new ArgError(`missing argument ${p.name}`);
    if (p.type === 'number') {
      const n = typeof v === 'number' ? v : Number(String(v).replace(/^[A-Za-z]+-/, ''));
      if (!Number.isInteger(n) || n < 0 || n > 1_000_000_000) throw new ArgError(`${p.name} must be a non-negative integer`);
      out[p.name] = n;
    } else {
      const s = String(v);
      if (s.length > (p.maxLength ?? 200)) throw new ArgError(`${p.name} is too long`);
      if (p.enum && !p.enum.includes(s)) throw new ArgError(`${p.name} must be one of ${p.enum.join(', ')}`);
      if (p.pattern && !p.pattern.test(s)) throw new ArgError(`${p.name} has an invalid format`);
      out[p.name] = s;
    }
  }
  return out;
}

/** Signature line used in prompts: `- orders.get(order_id: number): Read one order`. */
export function signature(def: ToolDef): string {
  const ps = def.params.map((p) => `${p.name}: ${p.enum ? p.enum.join('|') : p.type}`).join(', ');
  return `- ${def.name}(${ps}): ${def.description}${def.effect === 'write' ? ' [writes]' : ''}`;
}
