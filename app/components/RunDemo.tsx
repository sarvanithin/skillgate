'use client';
import { useMemo, useState } from 'react';

export interface DemoSkill { team: string; name: string; description: string; version: string; examples: string[] }

interface TraceStep { step: number; kind: string; tool?: string; args?: unknown; ok?: boolean; result?: unknown; text?: string }
interface Decision { step: number; tool: string; outcome: string; layer: string; reasons: string[]; sql?: string | null }
interface RunResponse {
  audit_id: string; version: string; hash: string; answer: string; trace: TraceStep[]; policy: Decision[];
  writes: { table: string; id: number; op: string; set: Record<string, unknown> }[]; timings_us: { gateway: number }; error?: string;
}

export default function RunDemo({ skills }: { skills: DemoSkill[] }) {
  const teams = useMemo(() => [...new Set(skills.map((s) => s.team))], [skills]);
  const [team, setTeam] = useState(teams[0]);
  const inTeam = skills.filter((s) => s.team === team);
  const [name, setName] = useState(inTeam[0]?.name ?? '');
  const skill = skills.find((s) => s.team === team && s.name === name) ?? inTeam[0];
  const [input, setInput] = useState(skill?.examples[0] ?? '');
  const [confirm, setConfirm] = useState<'yes' | 'no'>('yes');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<RunResponse | null>(null);

  const pickTeam = (t: string) => {
    setTeam(t);
    const first = skills.find((s) => s.team === t);
    setName(first?.name ?? '');
    setInput(first?.examples[0] ?? '');
    setRes(null);
  };
  const pickSkill = (n: string) => {
    setName(n);
    setInput(skills.find((s) => s.team === team && s.name === n)?.examples[0] ?? '');
    setRes(null);
  };
  const run = async () => {
    setBusy(true);
    try {
      const r = await fetch('/api/v1/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ team, skill: skill.name, input, confirm }) });
      setRes(await r.json());
    } catch (e) {
      setRes({ error: String(e) } as RunResponse);
    } finally {
      setBusy(false);
    }
  };
  const decisionFor = (step: number) => res?.policy.find((p) => p.step === step);

  return (
    <div className="card">
      <div className="row">
        <select value={team} onChange={(e) => pickTeam(e.target.value)} aria-label="team">{teams.map((t) => <option key={t}>{t}</option>)}</select>
        <select value={skill?.name} onChange={(e) => pickSkill(e.target.value)} aria-label="skill">{inTeam.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}</select>
        <span className="muted small">v{skill?.version}: {skill?.description}</span>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        {skill?.examples.map((x, i) => <button key={i} className="ghost small" style={{ fontWeight: 400, padding: '4px 10px' }} onClick={() => setInput(x)}>{x.length > 48 ? `${x.slice(0, 46)}...` : x}</button>)}
      </div>
      <div style={{ marginTop: 10 }}>
        <input type="text" value={input} maxLength={2000} onChange={(e) => setInput(e.target.value)} aria-label="request" />
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <label className="small muted">If asked to confirm, the user says <select value={confirm} onChange={(e) => setConfirm(e.target.value as 'yes' | 'no')}><option>yes</option><option>no</option></select></label>
        <button onClick={run} disabled={busy || !input.trim()}>{busy ? 'Running...' : 'Run request'}</button>
      </div>
      {res?.error && <p className="block">{res.error}</p>}
      {res && !res.error && (
        <div style={{ marginTop: 16 }}>
          <p><b>Answer:</b> {res.answer}</p>
          <ol className="trace">
            {res.trace.map((t, i) => {
              const d = t.kind === 'tool' ? decisionFor(t.step) : undefined;
              return (
                <li key={i} className={d?.outcome}>
                  <span className="mono">{t.kind === 'tool' ? `${t.tool}(${JSON.stringify(t.args)})` : t.kind}</span>
                  {d && <span className="pill" style={{ marginLeft: 8 }}>{d.layer}: {d.outcome}{d.reasons.length ? ` (${[...new Set(d.reasons)].join(', ')})` : ''}</span>}
                  <pre>{t.kind === 'tool' ? JSON.stringify(t.result).slice(0, 400) : t.text}</pre>
                  {d?.sql && <pre>executed: {d.sql}</pre>}
                </li>
              );
            })}
          </ol>
          <p className="small muted">
            Writes: {res.writes.length ? res.writes.map((w) => `${w.table}#${w.id} ${JSON.stringify(w.set)}`).join('; ') : 'none'} (demo database is reset per request).
            Gateway overhead {(res.timings_us.gateway / 1000).toFixed(2)} ms. Audit id <span className="mono">{res.audit_id}</span>, skill hash <span className="mono">{res.hash}</span>.
          </p>
        </div>
      )}
    </div>
  );
}
