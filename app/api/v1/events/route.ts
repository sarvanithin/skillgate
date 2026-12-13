import type { EventType } from '@/src/domain/types';
import { registry } from '@/src/server';

export const runtime = 'nodejs';
const TYPES: EventType[] = ['skill_proposed', 'eval_run', 'gate_passed', 'gate_blocked', 'skill_published', 'request_served'];

/** GET /api/v1/events?type=gate_blocked&limit=50: newest first. */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const type = url.searchParams.get('type');
  if (type && !TYPES.includes(type as EventType)) return Response.json({ error: `type must be one of ${TYPES.join(', ')}` }, { status: 400 });
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') ?? 50) || 50));
  const all = registry().log.all();
  const events = (type ? all.filter((e) => e.type === type) : all).slice(-limit).reverse();
  return Response.json({ total: all.length, events });
}
