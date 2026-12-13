import { registry } from '@/src/server';

export const runtime = 'nodejs';

/** GET /api/v1/skills: published skills with versions, plus teams. */
export async function GET(): Promise<Response> {
  const reg = registry();
  return Response.json({
    teams: [...reg.teams.values()],
    skills: reg.skills().map((s) => ({ ...s, versions: reg.versions(s.team, s.name) })),
  });
}
