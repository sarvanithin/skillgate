/** Shared helpers for API routes: JSON parsing with a size cap and error responses. */
import { GatewayError } from './gateway/gateway';
import { SkillFileError } from './registry/skill-file';

export const MAX_BODY = 40_000;

export class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_BODY) throw new HttpError(`body exceeds ${MAX_BODY} bytes`, 413);
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(`body exceeds ${MAX_BODY} bytes`, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError('body must be JSON', 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError('body must be a JSON object', 400);
  return body as Record<string, unknown>;
}

export function errorResponse(e: unknown): Response {
  const status = e instanceof HttpError || e instanceof GatewayError ? e.status : e instanceof SkillFileError ? 422 : 500;
  const message = status === 500 ? 'internal error' : (e as Error).message;
  if (status === 500) console.error(e);
  return Response.json({ error: message }, { status });
}
