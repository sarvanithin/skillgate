import { z } from 'zod';
import { errorResponse, HttpError, readJson } from '@/src/api';
import { runSkill } from '@/src/gateway/gateway';
import { ScriptedBackend } from '@/src/models/scripted';
import { registry } from '@/src/server';

export const runtime = 'nodejs';

const schema = z.object({
  team: z.string().min(1).max(48),
  skill: z.string().min(1).max(48),
  input: z.string().min(1).max(2000),
  tenant: z.number().int().min(1).max(1000).optional(),
  confirm: z.enum(['yes', 'no']).optional(),
}).strict();

/** POST /api/v1/run {team, skill, input, tenant?, confirm?}: one request through the gateway (deterministic backend). */
export async function POST(req: Request): Promise<Response> {
  try {
    const parsed = schema.safeParse(await readJson(req));
    if (!parsed.success) throw new HttpError(parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '), 400);
    const { team, skill, input, tenant, confirm } = parsed.data;
    const r = await runSkill(registry(), { team, skill, input, tenant }, { backend: new ScriptedBackend(), record: true, actor: 'api', user: { confirm: confirm ?? 'yes' } });
    return Response.json({
      audit_id: r.auditId, team: r.team, skill: r.skill, version: r.version, hash: r.hash, backend: r.backend,
      answer: r.answer, replies: r.replies, trace: r.trace, policy: r.policy, writes: r.writes,
      timings_us: { gateway: Math.round(r.timings.gatewayUs), tools: Math.round(r.timings.toolUs), model: Math.round(r.timings.modelUs) },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
