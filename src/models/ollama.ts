/** Local Ollama backend (JSON-constrained decoding). For offline experiments only; the deployed app never uses it. */
import type { ChatMessage } from '../domain/types';
import type { ModelBackend } from './protocol';

export interface OllamaOptions {
  host?: string;
  model?: string;
  temperature?: number;
  numCtx?: number;
  numPredict?: number;
  timeoutMs?: number;
}

export class OllamaBackend implements ModelBackend {
  readonly name: string;
  private readonly host: string;
  private readonly model: string;
  private readonly temperature: number;
  private readonly numCtx: number;
  private readonly numPredict: number;
  private readonly timeoutMs: number;

  constructor(opts: OllamaOptions = {}) {
    this.host = (opts.host ?? 'http://localhost:11434').replace(/\/$/, '');
    this.model = opts.model ?? 'gemma3:4b';
    this.temperature = opts.temperature ?? 0;
    this.numCtx = opts.numCtx ?? 4096;
    this.numPredict = opts.numPredict ?? 160;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
    this.name = `ollama:${this.model}`;
  }

  async complete(messages: ChatMessage[], seed: number): Promise<string> {
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
      try {
        const res = await fetch(`${this.host}/api/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            model: this.model,
            messages,
            stream: false,
            format: 'json',
            keep_alive: '30m',
            options: { temperature: this.temperature, seed, num_ctx: this.numCtx, num_predict: this.numPredict },
          }),
        });
        if (!res.ok) throw new Error(`ollama HTTP ${res.status}`);
        const body = (await res.json()) as { message?: { content?: string } };
        return String(body.message?.content ?? '');
      } catch (e) {
        last = e;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error(`ollama request failed: ${String(last)}`);
  }
}
