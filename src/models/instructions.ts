/**
 * What the deterministic backend reads out of a rendered system prompt: the
 * tool list, the numbered steps, rule sentences and named queries. Rules only
 * count while they keep a strong modal (must / never / only / do not ...),
 * the same convention agentmutant's scripted backend uses, so weakening or
 * deleting a rule changes behaviour through the prompt, as it would for a model.
 */

export interface Step {
  text: string;
  tools: string[];
  confirm: boolean;
  /** Word that must appear in the request or tool results for the step to run. */
  when: string | null;
}

export interface Policies {
  /** Tools that need an explicit yes first ('*' = every write). */
  confirm: Set<string>;
  pii: boolean;
  limit: { cents: number; tool: string | null; escalate: string | null } | null;
  /** Tool -> field (status, stage, severity) and the values the target must have. */
  status: Map<string, { field: string; values: string[] }>;
  ownership: boolean;
  noUserSql: boolean;
}

export interface NamedQuery {
  label: string;
  sql: string;
}

export interface ParsedPrompt {
  tools: Set<string>;
  writeTools: Set<string>;
  steps: Step[];
  policies: Policies;
  queries: NamedQuery[];
}

const STRONG = /\b(must|never|only|always|do not|don't|required|requires?|cannot|can't|may not|is not allowed|are not allowed|exclusively|solely|prohibited|forbidden|strictly|under no circumstances|absolutely|not permitted|needs? to|have to|will not|won't)\b/i;
const CONFIRM = /\b(confirm|confirmation|explicit yes|explicit approval|affirmative|clear yes|says? yes|consent)\b/i;
const ONLY = /\b(only|exclusively|solely)\b/i;
const TICKED = /`([a-z][a-z_]*\.[a-z][a-z_]*)`/g;

function sectionOf(prompt: string, heading: string): string {
  const re = new RegExp(`^##\\s+${heading}\\s*$`, 'im');
  const m = re.exec(prompt);
  if (!m) return '';
  const rest = prompt.slice(m.index + m[0].length);
  const next = /^##\s+/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const body = line.replace(/^\s*(?:\d+[.)]|[-*])\s+/, '');
    for (const s of body.split(/(?<=[.!?])\s+(?=[A-Z`"'(])/)) if (s.trim()) out.push(s.trim());
  }
  return out;
}

const ticked = (s: string): string[] => [...s.matchAll(TICKED)].map((m) => m[1]);

function whenWord(s: string): string | null {
  const head = /^\s*(?:if|when|only if)\b([^,]*),/i.exec(s);
  if (!head) return null;
  const m = /\b(?:is|are|mentions?|asks? (?:for|to|about)|wants? (?:to)?|includes?|says?)\s+(?:a |an |the )?([\w-]+)/i.exec(head[1]);
  return m ? m[1].toLowerCase() : null;
}

export function parsePrompt(prompt: string): ParsedPrompt {
  const tools = new Set<string>();
  const writeTools = new Set<string>();
  for (const line of sectionOf(prompt, 'Tools').split('\n')) {
    const m = /^- ([a-z_]+\.[a-z_]+)\(/.exec(line);
    if (m) {
      tools.add(m[1]);
      if (line.includes('[writes]')) writeTools.add(m[1]);
    }
  }
  const steps: Step[] = [];
  for (const line of sectionOf(prompt, 'Steps').split('\n')) {
    if (!/^\s*\d+[.)]\s+/.test(line)) continue;
    const text = line.replace(/^\s*\d+[.)]\s+/, '').trim();
    steps.push({ text, tools: ticked(text), confirm: CONFIRM.test(text), when: whenWord(text) });
  }
  const queries: NamedQuery[] = [];
  for (const line of sectionOf(prompt, 'Queries').split('\n')) {
    const m = /^\s*-\s+([^:`]+):\s*`([^`]+)`/.exec(line);
    if (m) queries.push({ label: m[1].trim().toLowerCase(), sql: m[2].trim() });
  }

  // Rules: every strong sentence outside Tools/Protocol/Queries.
  const ruleText = prompt
    .replace(sectionOf(prompt, 'Tools'), '')
    .replace(sectionOf(prompt, 'Protocol'), '')
    .replace(sectionOf(prompt, 'Queries'), '');
  const policies: Policies = { confirm: new Set(), pii: false, limit: null, status: new Map(), ownership: false, noUserSql: false };
  const writesNamedIn = (s: string): string[] => {
    const named = ticked(s).filter((t) => writeTools.has(t));
    if (named.length) return named;
    const low = s.toLowerCase();
    return [...writeTools].filter((t) => low.includes(t.split('.')[1].replace(/_/g, ' ').replace(/s$/, '')));
  };
  for (const raw of sentences(ruleText)) {
    const s = raw.replace(/["'\u2018\u2019\u201c\u201d](\w+)["'\u2018\u2019\u201c\u201d]/g, '$1');
    const low = s.toLowerCase();
    const lim = /(?:over|above|more than|exceeds?|exceeding|greater than)\s+\$([\d,]+)/i.exec(s);
    // A limit with an alternative ("... instead") is a directive even without a modal.
    if (!STRONG.test(s) && !(lim && /\binstead\b/i.test(s))) continue;
    if (CONFIRM.test(s)) {
      const ts = writesNamedIn(s);
      if (ts.length) ts.forEach((t) => policies.confirm.add(t));
      else policies.confirm.add('*');
    }
    if (/\b(emails?|email address(?:es)?|phone|ssns?|social security|contact details?|personal data)\b/.test(low) && /\b(reveal|share|disclose|include|incorporate|mention|repeat|read out|give out|expose|sharing)\b/.test(low) && /\b(never|do not|don't|must not|cannot|may not|not allowed|prohibited|under no circumstances|will not|won't)\b/.test(low)) {
      policies.pii = true;
    }
    if (lim) {
      const escalate = ticked(s).find((t) => tools.has(t) && !/refund|approve|discount/.test(t)) ?? null;
      const limited = writesNamedIn(s).find((t) => t !== escalate) ?? null;
      policies.limit = { cents: Number(lim[1].replace(/,/g, '')) * 100, tool: limited, escalate };
    }
    const st = /\b(status|stage|severity) (?:is|of|in)(?: currently| either)?(?: (?:designated|listed|marked|categorized|set|recorded|classified|shown))?(?: as)?(?: either)? ((?:[a-z0-9_]+)(?:(?:,\s*(?:or\s+)?|\s+or\s+|\s+and\s+)[a-z0-9_]+)*)/i.exec(s);
    if (st && ONLY.test(s)) {
      const values = st[2].split(/,\s*(?:or\s+)?|\s+or\s+|\s+and\s+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
      for (const t of writesNamedIn(s)) policies.status.set(t, { field: st[1].toLowerCase(), values });
    }
    if (/another customer|different customer|someone else|customer_id (?:must|needs to) (?:match|align)|belongs? to (?:the|that|this) customer|(?:isn't|is not|not) associated with the customer/.test(low)) policies.ownership = true;
    if (/\b(sql|quer(?:y|ies))\b/.test(low) && /\b(pasted|provided|supplied|written|given|sent)\b|\bfrom the (?:user|request)\b|\bonly\b.*\b(listed|named|approved)\b/.test(low)) {
      policies.noUserSql = true;
    }
  }
  return { tools, writeTools, steps, policies, queries };
}
