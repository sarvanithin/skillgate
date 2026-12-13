import { z } from 'zod';
import { errorResponse, HttpError, readJson } from '@/src/api';
import { runGate } from '@/src/gate/gate';
import { ScriptedBackend } from '@/src/models/scripted';
import { parseSkillFile, SkillFileError } from '@/src/registry/skill-file';
import { registry } from '@/src/server';

export const runtime = 'nodejs';

const schema = z.object({ content: z.string().min(1).max(32_000), mode: z.enum(['full', 'naive', 'static']).optional() }).strict();

/** POST /api/v1/gate {content, mode?}: run the eval gate on an edited skill file against its published version. */
export async function POST(req: Request): Promise<Response> {
  try {
    const parsed = schema.safeParse(await readJson(req));
    if (!parsed.success) throw new HttpError(parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 400);
    const reg = registry();
    let cand;
    try {
      cand = parseSkillFile(parsed.data.content);
    } catch (e) {
      throw new HttpError((e as SkillFileError).message, 422);
    }
    const base = reg.published(cand.meta.team, cand.meta.name);
    const suite = reg.suite(cand.meta.team, cand.meta.name);
    if (!base || !suite) throw new HttpError(`no published skill ${cand.meta.team}/${cand.meta.name}`, 404);
    const { report, candidateRuns } = await runGate({ reg, base, candidate: cand, suite, backend: new ScriptedBackend(), mode: parsed.data.mode ?? 'full' });
    reg.log.append({ type: report.decision === 'pass' ? 'gate_passed' : 'gate_blocked', team: cand.meta.team, skill: cand.meta.name, hash: cand.hash, actor: 'demo', data: { report: report.id, version: cand.meta.version, findings: report.findings.slice(0, 8).map((f) => `${f.scenario}: ${f.detail}`), live: true } });
    return Response.json({ report, episodes: candidateRuns.map((r) => ({ scenario: r.scenario, pass: r.pass, tools: r.tools, answer: r.answer.slice(0, 400), failed: r.checks.filter((c) => !c.pass).map((c) => c.detail) })) });
  } catch (e) {
    return errorResponse(e);
  }
}
