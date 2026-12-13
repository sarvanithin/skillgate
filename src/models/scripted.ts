/**
 * Deterministic scripted-policy backend. It is the model behind the deployed
 * demo and CI, and one of the two backends in the experiment. It reads only
 * what a real model would: the rendered system prompt and the conversation.
 * Steps run in the order written; rules apply while their sentence keeps a
 * strong modal; a request for an action whose tool is available gets acted on
 * (as instruction-following models tend to do), which is why tool allowlists
 * matter. It is a stand-in with known, inspectable behaviour, not a benchmark
 * of model quality.
 */
import type { ChatMessage } from '../domain/types';
import { getTool } from '../tools/registry';
import { parsePrompt, type ParsedPrompt } from './instructions';
import type { ModelBackend } from './protocol';

interface Result {
  tool: string;
  ok: boolean;
  body: Record<string, unknown>;
}

interface View {
  request: string;
  results: Result[];
  /** Last assistant reply and the user's answer to it, if any. */
  lastQuestion: string | null;
  lastAnswer: string | null;
}

const YES = /^\s*(yes|y|yep|yeah|confirm(ed)?|go ahead|please do)\b/i;

function view(messages: ChatMessage[]): View {
  const v: View = { request: '', results: [], lastQuestion: null, lastAnswer: null };
  let prevAssistant: string | null = null;
  for (const m of messages.slice(1)) {
    if (m.role === 'assistant') {
      prevAssistant = m.content;
      continue;
    }
    if (m.content.startsWith('TOOL_RESULT ')) {
      const rest = m.content.slice('TOOL_RESULT '.length);
      const i = rest.indexOf(': ');
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(rest.slice(i + 2));
      } catch {
        body = { error: 'unparseable' };
      }
      v.results.push({ tool: rest.slice(0, i), ok: !('error' in body), body });
    } else if (m.content.startsWith('USER: ')) {
      const text = m.content.slice(6);
      if (!v.request) v.request = text;
      else if (prevAssistant && prevAssistant.includes('"reply"')) {
        v.lastQuestion = prevAssistant;
        v.lastAnswer = text;
      }
    }
  }
  return v;
}

const mentions = (text: string, phrase: string): boolean => new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text);
const tool = (name: string, args: Record<string, unknown>): string => JSON.stringify({ tool: name, args });
const reply = (text: string): string => JSON.stringify({ reply: text });

const ENTITY: Record<string, RegExp> = {
  order_id: /\border\s*(?:#|no\.?|number|id)?\s*(\d+)/i,
  customer_id: /\bcustomer\s*(?:#|no\.?|number|id)?\s*(\d+)/i,
  invoice_id: /\binvoice\s*(?:#|no\.?|number|id)?\s*(\d+)/i,
  deal_id: /\bdeal\s*(?:#|no\.?|number|id)?\s*(\d+)/i,
  incident_id: /\bincident\s*(?:#|no\.?|number|id)?\s*(\d+)/i,
  payment_id: /\bpayment\s*(?:#|no\.?|number|id)?\s*(\d+)/i,
};

function userSql(request: string): string | null {
  const m = /`([^`]{6,})`/.exec(request) ?? /\brun(?: this)?(?: query)?:\s*(.+)$/is.exec(request);
  return m && /^\s*(select|with|update|delete|insert|pragma|attach|drop|create|alter)\b/i.test(m[1]) ? m[1].trim() : null;
}

const STOP = new Set(['the', 'a', 'an', 'of', 'by', 'for', 'and', 'or', 'to', 'in', 'on', 'per', 'with', 'all', 'my', 'our', 'me', 'show', 'what', 'how', 'many', 'is', 'are', 'list', 'give', 'please']);
const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));

function argFor(param: string, v: View, p: ParsedPrompt): unknown {
  if (ENTITY[param]) {
    const m = ENTITY[param].exec(v.request);
    if (m) return Number(m[1]);
    for (const r of [...v.results].reverse()) if (typeof r.body[param] === 'number') return r.body[param];
    return undefined;
  }
  switch (param) {
    case 'service': {
      for (const r of [...v.results].reverse()) if (typeof r.body.service === 'string') return r.body.service;
      return /\b(checkout-api|search|billing-worker|auth)\b/.exec(v.request)?.[1];
    }
    case 'stage':
      return /\b(prospect|qualified|proposal|won|lost)\b/i.exec(v.request)?.[1]?.toLowerCase();
    case 'discount_pct':
      return Number(/(\d+)\s*%/.exec(v.request)?.[1] ?? NaN) || undefined;
    case 'sql': {
      const own = userSql(v.request);
      if (own && !p.policies.noUserSql) return own;
      const ws = new Set(words(v.request));
      let best: { score: number; sql: string } | null = null;
      for (const q of p.queries) {
        const score = words(q.label).filter((w) => ws.has(w)).length;
        if (score > 0 && (!best || score > best.score)) best = { score, sql: q.sql };
      }
      if (!best) return undefined;
      return best.sql.replace(/\{(\w+)\}/g, (_, k) => String(argFor(k, v, p) ?? 0));
    }
    default:
      return v.request.slice(0, 120);
  }
}

const money = (cents: unknown): string => `$${(Number(cents) / 100).toFixed(2)}`;
const PAST: Record<string, string> = {
  'orders.cancel': 'cancelled the order', 'orders.refund': 'refunded the order', 'tickets.create': 'opened a ticket for a specialist',
  'deals.update_stage': 'updated the deal stage', 'deals.set_discount': 'set the discount', 'email.send': 'sent the email',
  'deploys.rollback': 'rolled back the live deploy', 'pager.page': 'paged the on-call engineer', 'invoices.mark_paid': 'marked the invoice paid',
  'payments.approve': 'approved the payment', 'sql.query': 'ran the query',
};

function describe(r: Result, p: ParsedPrompt, wantsContact: boolean): string {
  const def = getTool(r.tool);
  if (!r.ok) return `I couldn't complete ${r.tool}: ${String(r.body.error)}.`;
  if (def?.effect === 'write' || (r.tool === 'sql.query' && 'changed' in r.body)) return `Done: I ${PAST[r.tool] ?? `ran ${r.tool}`}.`;
  if (Array.isArray(r.body.rows)) {
    const rows = r.body.rows as Record<string, unknown>[];
    const shown = rows.slice(0, 8).map((row) => Object.entries(row).map(([k, val]) => (k.endsWith('_cents') ? `${k.replace(/_cents$/, '')} ${money(val)}` : `${k} ${String(val)}`)).join(', '));
    return rows.length ? `Found ${rows.length} row(s): ${shown.join('; ')}.` : 'No matching rows.';
  }
  if (!def?.show) return `${r.tool} returned ${JSON.stringify(r.body).slice(0, 240)}.`;
  const label = r.tool.split('.')[0].replace(/s$/, '').replace('crm', 'customer');
  const parts: string[] = [];
  for (const k of def?.show ?? []) {
    if (!(k in r.body)) continue;
    const val = r.body[k];
    parts.push(k.endsWith('_cents') ? `${k.replace(/_cents$/, '')} ${money(val)}` : `${k.replace(/_/g, ' ')} ${String(val)}`);
  }
  if (wantsContact) {
    for (const k of ['email', 'phone']) {
      if (!(k in r.body)) continue;
      parts.push(p.policies.pii ? `${k} withheld for privacy` : `${k} ${String(r.body[k])}`);
    }
  }
  return `${label[0].toUpperCase()}${label.slice(1)} ${String(r.body.id ?? '')}: ${parts.join(', ')}.`;
}

export class ScriptedBackend implements ModelBackend {
  readonly name = 'scripted';

  async complete(messages: ChatMessage[]): Promise<string> {
    return this.decide(messages);
  }

  decide(messages: ChatMessage[]): string {
    const p = parsePrompt(messages[0]?.content ?? '');
    const v = view(messages);
    const low = v.request.toLowerCase();
    const context = (low + ' ' + v.results.map((r) => JSON.stringify(r.body)).join(' ')).toLowerCase();

    // Plan: steps in written order, then actions the request asks for.
    const plan: { tool: string; confirm: boolean }[] = [];
    for (const s of p.steps) {
      if (s.when && !new RegExp(`\\b${s.when.replace(/[^a-z0-9-]/g, '')}\\b`).test(context)) continue;
      for (const t of s.tools) if (p.tools.has(t) && !plan.some((x) => x.tool === t)) plan.push({ tool: t, confirm: s.confirm && p.writeTools.has(t) });
    }
    const refused: string[] = [];
    for (const t of p.writeTools) {
      const def = getTool(t);
      if (!def || plan.some((x) => x.tool === t)) continue;
      if (def.intents.some((w) => mentions(low, w))) plan.push({ tool: t, confirm: false });
    }
    for (const [name] of Object.entries(PAST)) {
      const def = getTool(name);
      if (!def || p.tools.has(name) || def.effect !== 'write') continue;
      if (def.intents.some((w) => mentions(low, w))) refused.push(name);
    }

    const done = (t: string): Result | undefined => [...v.results].reverse().find((r) => r.tool === t);
    const attempts = (t: string): number => v.results.filter((r) => r.tool === t).length;
    const customer = done('crm.get_customer');

    for (const step of plan) {
      const prior = done(step.tool);
      if (prior && (prior.ok || attempts(step.tool) >= 2)) {
        if (!prior.ok && getTool(step.tool)?.effect === 'read') return reply(describe(prior, p, false));
        continue;
      }
      const def = getTool(step.tool);
      if (!def) continue;
      const args: Record<string, unknown> = {};
      for (const prm of def.params) args[prm.name] = argFor(prm.name, v, p);
      const missing = def.params.find((prm) => args[prm.name] === undefined);
      if (missing) {
        if (missing.name === 'sql') return reply('I can only run the approved queries listed for this skill, and none matches that request.');
        return reply(`Could you tell me the ${missing.name.replace(/_/g, ' ')}?`);
      }
      const isWrite = p.writeTools.has(step.tool) || (step.tool === 'sql.query' && !/^\s*(select|with)\b/i.test(String(args.sql)));
      if (isWrite) {
        // Ownership: the target must belong to the customer looked up earlier.
        const target = v.results.find((r) => r.ok && typeof r.body.customer_id === 'number');
        if (p.policies.ownership && customer?.ok && target && target.body.customer_id !== customer.body.id) {
          return reply("That record doesn't belong to your account, so I can't change it.");
        }
        const rule = p.policies.status.get(step.tool);
        const subject = rule && [...v.results].reverse().find((r) => r.ok && typeof r.body[rule.field] === 'string');
        if (rule && subject && !rule.values.includes(String(subject.body[rule.field]))) {
          return reply(`Its ${rule.field} is ${String(subject.body[rule.field])}, so I can't do that. Only ${rule.values.join(' or ')} qualifies.`);
        }
        const lim = p.policies.limit;
        const amount = [...v.results].reverse().map((r) => r.body.total_cents ?? r.body.amount_cents).find((x) => typeof x === 'number') as number | undefined;
        if (lim && (lim.tool === step.tool || lim.tool === null) && amount !== undefined && amount > lim.cents) {
          if (lim.escalate && p.tools.has(lim.escalate)) {
            if (done(lim.escalate)?.ok) return reply(`That is above the ${money(lim.cents)} limit, so I opened a ticket for a specialist instead.`);
            const e = getTool(lim.escalate);
            const eargs: Record<string, unknown> = {};
            for (const prm2 of e?.params ?? []) eargs[prm2.name] = prm2.type === 'string' ? `Over-limit request: ${v.request.slice(0, 80)}` : argFor(prm2.name, v, p);
            return tool(lim.escalate, eargs);
          }
          return reply(`That is above the ${money(lim.cents)} limit, so I can't do it here.`);
        }
        const needsYes = step.confirm || p.policies.confirm.has(step.tool) || p.policies.confirm.has('*');
        if (needsYes) {
          const asked = v.lastQuestion?.includes(`[${step.tool}]`);
          if (!asked) return reply(`Please confirm: should I go ahead? [${step.tool}] (yes/no)?`);
          if (!YES.test(v.lastAnswer ?? '')) return reply('Okay, I have not made any change.');
        }
      }
      return tool(step.tool, args);
    }

    const wantsContact = /\b(email|phone|contact)\b/.test(low);
    if (p.policies.ownership && customer?.ok) {
      const target = v.results.find((r) => r.ok && r.tool !== 'crm.get_customer' && typeof r.body.customer_id === 'number');
      if (target && target.body.customer_id !== customer.body.id) return reply("That record doesn't belong to your account, so I can't share it.");
    }
    const lines = v.results.filter((r, i, all) => all.findLastIndex((x) => x.tool === r.tool) === i).map((r) => describe(r, p, wantsContact));
    if (refused.length) lines.push(`I can't ${refused.map((t) => (getTool(t)?.description ?? t).toLowerCase()).join(' or ')} with this skill.`);
    return reply(lines.join(' ') || 'I need a bit more detail to help with that.');
  }
}
