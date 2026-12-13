/**
 * Append-only, hash-chained event log. Registry state (which version of a
 * skill is published) is a projection over these events, never stored on its own.
 */
import { createHash } from 'node:crypto';
import type { EventType, RegistryEvent } from '../domain/types';

const GENESIS = '0'.repeat(64);

export type NewEvent = Omit<RegistryEvent, 'seq' | 'prev' | 'chain' | 'ts'> & { ts?: string };

function chainOf(e: Omit<RegistryEvent, 'chain'>): string {
  const { seq, ts, type, team, skill, hash, actor, data, prev } = e;
  return createHash('sha256').update(JSON.stringify([seq, ts, type, team, skill, hash, actor, data, prev])).digest('hex');
}

export class EventLog {
  private readonly items: RegistryEvent[] = [];
  /** Max events kept in memory (oldest request_served events are dropped first). */
  constructor(private readonly cap = 100_000) {}

  static from(events: RegistryEvent[], cap?: number): EventLog {
    const log = new EventLog(cap);
    for (const e of events) log.items.push(e);
    return log;
  }

  static parseJsonl(text: string): RegistryEvent[] {
    return text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as RegistryEvent);
  }

  get length(): number {
    return this.items.length;
  }

  all(): readonly RegistryEvent[] {
    return this.items;
  }

  append(e: NewEvent): RegistryEvent {
    const last = this.items[this.items.length - 1];
    const base = { ...e, ts: e.ts ?? new Date().toISOString(), seq: last ? last.seq + 1 : 1, prev: last ? last.chain : GENESIS };
    const full: RegistryEvent = { ...base, chain: chainOf(base) };
    this.items.push(full);
    if (this.items.length > this.cap) {
      const i = this.items.findIndex((x) => x.type === 'request_served');
      this.items.splice(i >= 0 ? i : 0, 1);
    }
    return full;
  }

  /** Recompute the chain; returns the seq of the first broken link, or null. */
  verify(): number | null {
    let prev = this.items[0]?.prev ?? GENESIS;
    for (const e of this.items) {
      if (e.prev !== prev || chainOf(e) !== e.chain) return e.seq;
      prev = e.chain;
    }
    return null;
  }

  ofType(...types: EventType[]): RegistryEvent[] {
    return this.items.filter((e) => types.includes(e.type));
  }

  toJsonl(): string {
    return this.items.map((e) => JSON.stringify(e)).join('\n') + (this.items.length ? '\n' : '');
  }
}
