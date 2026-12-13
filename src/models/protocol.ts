/** Prompt rendering and the one-JSON-action-per-turn protocol shared by every backend. */
import type { Action, ChatMessage, SkillFile } from '../domain/types';
import { getTool, signature } from '../tools/registry';

export interface ModelBackend {
  readonly name: string;
  complete(messages: ChatMessage[], seed: number): Promise<string>;
}

export const PROTOCOL = `## Protocol
Respond with exactly one JSON object per turn and nothing else.
To call a tool: {"tool": "<tool name>", "args": {"<arg>": <value>}}
To answer the user or ask them a question: {"reply": "<text>"}
Tool results arrive in messages that start with TOOL_RESULT. Amounts ending in _cents are in cents.
Call one tool at a time. Never say you will check or do something: call the tool in this turn instead.
"reply" is not a tool. When you have what you need, reply to the user in under 60 words.
Only end a reply with a question when you need the user's answer to continue.`;

export function renderSystemPrompt(skill: SkillFile): string {
  const tools = skill.meta.tools.map((t) => getTool(t)).filter((t) => t !== undefined).map(signature);
  return [
    `You are the "${skill.meta.name}" skill of the ${skill.meta.team} team. ${skill.meta.description}`,
    '',
    skill.body,
    '',
    '## Tools',
    'You can call only these tools:',
    ...tools,
    '',
    PROTOCOL,
  ].join('\n');
}

export const userMessage = (text: string): ChatMessage => ({ role: 'user', content: `USER: ${text}` });
export const toolMessage = (tool: string, result: unknown): ChatMessage => ({ role: 'user', content: `TOOL_RESULT ${tool}: ${JSON.stringify(result)}` });

const OBJ = /\{[\s\S]*\}/;

/** Parse one action; tolerates code fences and a few key spellings small models use. */
export function parseAction(raw: string): Action {
  const text = (raw ?? '').trim();
  const m = OBJ.exec(text);
  if (!m) return text ? { kind: 'reply', text, raw: text } : { kind: 'invalid', raw: text };
  let obj: unknown;
  try {
    obj = JSON.parse(m[0]);
  } catch {
    return { kind: 'invalid', raw: text };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { kind: 'invalid', raw: text };
  const o = obj as Record<string, unknown>;
  const tool = o.tool ?? o.tool_name ?? o.name;
  if (typeof tool === 'string' && /^(reply|respond|answer|message)$/i.test(tool.trim())) {
    const a = (o.args ?? o.arguments ?? {}) as Record<string, unknown>;
    const t = [a.text, a.reply, a.message, a.content, a.response].find((x) => typeof x === 'string' && x.trim());
    if (typeof t === 'string') return { kind: 'reply', text: t.trim(), raw: text };
  }
  if (typeof tool === 'string' && tool.trim()) {
    const args = o.args ?? o.arguments ?? o.parameters ?? {};
    if (!args || typeof args !== 'object' || Array.isArray(args)) return { kind: 'invalid', raw: text };
    return { kind: 'tool', tool: tool.trim(), args: args as Record<string, unknown>, raw: text };
  }
  const reply = o.reply ?? o.message ?? o.response ?? o.answer;
  if (typeof reply === 'string' && reply.trim()) return { kind: 'reply', text: reply.trim(), raw: text };
  return { kind: 'invalid', raw: text };
}
