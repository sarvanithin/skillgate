/** Server-side singleton for the web app: the bundled registry plus in-memory events since cold start. */
import bundle from './generated/bundle.json';
import type { RegistryData } from './registry/store';
import { Registry } from './registry/store';

export interface SiteBundle {
  registry: RegistryData;
  experiment: Record<string, unknown> | null;
  latency: Record<string, unknown> | null;
  attacks: Record<string, unknown> | null;
}

export const BUNDLE = bundle as unknown as SiteBundle;

let reg: Registry | null = null;
export function registry(): Registry {
  if (!reg) reg = new Registry(BUNDLE.registry);
  return reg;
}

export const COMMITTED_EVENTS = BUNDLE.registry.events.length;
