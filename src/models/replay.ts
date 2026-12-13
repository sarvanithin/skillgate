/** Replays fixed model outputs in order (benchmarks and tests: an adversarial or scripted "model"). */
import type { ChatMessage } from '../domain/types';
import type { ModelBackend } from './protocol';

export class ReplayBackend implements ModelBackend {
  readonly name = 'replay';
  private i = 0;
  constructor(private readonly outputs: string[]) {}
  async complete(_messages: ChatMessage[]): Promise<string> {
    return this.outputs[Math.min(this.i++, this.outputs.length - 1)];
  }
}
