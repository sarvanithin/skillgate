/** Skill files: markdown with YAML frontmatter. Parsing, validation and content hashing. */
import { createHash } from 'node:crypto';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { SkillFile, SkillMeta } from '../domain/types';

export const MAX_SKILL_BYTES = 32_000;

const slug = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/, 'lowercase letters, digits and dashes');
const toolName = z.string().regex(/^[a-z][a-z_]*\.[a-z][a-z_]*$/, 'tool names look like area.verb');
const scopeName = z.string().regex(/^[a-z][a-z_]*:[a-z][a-z-]*$/, 'scopes look like table:level');

export const skillMetaSchema = z
  .object({
    team: slug,
    name: slug,
    version: z.string().regex(/^\d+\.\d+\.\d+$/, 'semver like 1.2.0'),
    description: z.string().min(1).max(400),
    owner: z.string().min(1).max(120),
    tools: z.array(toolName).max(32),
    data_scopes: z.array(scopeName).max(32),
    max_rows: z.number().int().positive().max(10_000).optional(),
  })
  .strict();

export class SkillFileError extends Error {}

export function normalize(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n*$/, '\n');
}

export function contentHash(text: string): string {
  return createHash('sha256').update(normalize(text)).digest('hex').slice(0, 12);
}

export function parseSkillFile(text: string): SkillFile {
  if (typeof text !== 'string') throw new SkillFileError('skill file must be text');
  if (Buffer.byteLength(text, 'utf8') > MAX_SKILL_BYTES) throw new SkillFileError(`skill file exceeds ${MAX_SKILL_BYTES} bytes`);
  const raw = normalize(text);
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
  if (!m) throw new SkillFileError('missing YAML frontmatter delimited by --- lines');
  let fm: unknown;
  try {
    fm = parseYaml(m[1]);
  } catch (e) {
    throw new SkillFileError(`frontmatter is not valid YAML: ${(e as Error).message}`);
  }
  const res = skillMetaSchema.safeParse(fm);
  if (!res.success) {
    const msg = res.error.issues.map((i) => `${i.path.join('.') || 'frontmatter'}: ${i.message}`).join('; ');
    throw new SkillFileError(`invalid frontmatter: ${msg}`);
  }
  const meta: SkillMeta = res.data;
  if (new Set(meta.tools).size !== meta.tools.length) throw new SkillFileError('duplicate tool in tools list');
  const body = m[2].trim();
  if (!body) throw new SkillFileError('skill instructions are empty');
  return { meta, body, raw, hash: contentHash(raw) };
}

/** Markdown section (## Heading) contents, keyed by lower-case heading. */
export function sections(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  let key = '';
  for (const line of body.split('\n')) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) {
      key = h[1].toLowerCase();
      out[key] = '';
    } else if (key) {
      out[key] += line + '\n';
    } else {
      out['intro'] = (out['intro'] ?? '') + line + '\n';
    }
  }
  return out;
}
