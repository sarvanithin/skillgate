import { lineDiff } from '@/src/registry/diff';
import { registry } from '@/src/server';

export const runtime = 'nodejs';

/** GET /api/v1/skills/:team/:name?from=<hash>&to=<hash>: published file, versions, eval suite, optional diff. */
export async function GET(req: Request, ctx: { params: Promise<{ team: string; name: string }> }): Promise<Response> {
  const { team, name } = await ctx.params;
  const reg = registry();
  const skill = reg.published(team, name);
  if (!skill) return Response.json({ error: `no published skill ${team}/${name}` }, { status: 404 });
  const url = new URL(req.url);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  let diff = null;
  if (from && to) {
    const a = reg.blobs.get(from);
    const b = reg.blobs.get(to);
    if (!a || !b) return Response.json({ error: 'unknown version hash' }, { status: 404 });
    diff = lineDiff(a, b);
  }
  return Response.json({ team, name, hash: skill.hash, meta: skill.meta, content: skill.raw, versions: reg.versions(team, name), suite: reg.suite(team, name), diff });
}
