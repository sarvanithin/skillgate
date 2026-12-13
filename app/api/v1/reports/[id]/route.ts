import { registry } from '@/src/server';

export const runtime = 'nodejs';

/** GET /api/v1/reports/:id: a recorded gate report. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const r = registry().reports.get(id);
  return r ? Response.json(r) : Response.json({ error: 'unknown report' }, { status: 404 });
}
