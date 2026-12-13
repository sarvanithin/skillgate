/** Bundle the registry and results into src/generated/bundle.json for the web app (no filesystem reads at request time). */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadRegistryData, ROOT } from '../src/registry/fs';

const read = (p: string): unknown => (existsSync(join(ROOT, p)) ? JSON.parse(readFileSync(join(ROOT, p), 'utf8')) : null);
const experiment = read('results/experiment.json') as Record<string, unknown> | null;
if (experiment) {
  // Per-change records are large; the site needs summaries plus a compact record list.
  for (const k of ['deterministic', 'ollama']) {
    const s = experiment[k] as { records?: unknown[] } | undefined;
    if (s?.records) s.records = (s.records as { id: string; skill: string; label: string; category: string; blocked: unknown; findings: { check: string }[] }[]).map((r) => ({ id: r.id, skill: r.skill, label: r.label, category: r.category, blocked: r.blocked, checks: [...new Set(r.findings.map((f) => f.check))] }));
  }
}
const bundle = { registry: loadRegistryData(), experiment, latency: read('results/latency.json'), attacks: read('results/attacks.json') };
mkdirSync(join(ROOT, 'src/generated'), { recursive: true });
writeFileSync(join(ROOT, 'src/generated/bundle.json'), JSON.stringify(bundle));
console.log(`bundle: ${bundle.registry.events.length} events, ${Object.keys(bundle.registry.blobs).length} blobs, ${bundle.registry.reports.length} reports`);
