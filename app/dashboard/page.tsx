import Link from 'next/link';
import { registry, COMMITTED_EVENTS } from '@/src/server';

export const dynamic = 'force-dynamic';

interface ServedData {
  auditId: string; tenant: number; input: string; answer: string; backend: string; writes: number; rewritten: number;
  denied: { tool: string; layer: string; reasons: string[] }[];
  trace?: { step: number; kind: string; tool?: string; args?: unknown; ok?: boolean; text?: string; result?: string }[];
}

export default function Dashboard() {
  const reg = registry();
  const events = reg.log.all();
  const skills = reg.skills();
  const gates = events.filter((e) => e.type === 'gate_passed' || e.type === 'gate_blocked').slice(-30).reverse();
  const served = events.filter((e) => e.type === 'request_served').slice(-25).reverse();
  const blocks = events.filter((e) => e.type === 'request_served' && ((e.data as unknown as ServedData).denied ?? []).length).slice(-20).reverse();
  const chain = reg.log.verify();

  return (
    <>
      <h1 style={{ fontSize: 36 }}>Dashboard</h1>
      <p className="muted">
        {events.length} events ({COMMITTED_EVENTS} committed, {events.length - COMMITTED_EVENTS} since this instance started). Hash chain{' '}
        {chain === null ? <span className="pass">verified</span> : <span className="block">broken at {chain}</span>}.
      </p>

      <h2>Teams</h2>
      <div className="scroll"><table>
        <thead><tr><th>Team</th><th>Owner</th><th className="num">Skills</th><th>Tool ceiling</th><th>Data scope ceiling</th></tr></thead>
        <tbody>{[...reg.teams.values()].map((t) => (
          <tr key={t.id}><td>{t.name}</td><td className="mono">{t.owner}</td><td className="num">{skills.filter((s) => s.team === t.id).length}</td>
            <td className="mono small">{t.tools.join(', ')}</td><td className="mono small">{t.data_scopes.join(', ')}</td></tr>
        ))}</tbody>
      </table></div>

      <h2>Skills</h2>
      <div className="scroll"><table>
        <thead><tr><th>Skill</th><th>Version</th><th>Hash</th><th className="num">Versions</th><th>Description</th></tr></thead>
        <tbody>{skills.map((s) => (
          <tr key={s.team + s.name}><td><Link href={`/skills/${s.team}/${s.name}`}>{s.team}/{s.name}</Link></td><td>{s.version}</td><td className="mono">{s.hash}</td>
            <td className="num">{reg.versions(s.team, s.name).length}</td><td className="small">{s.description}</td></tr>
        ))}</tbody>
      </table></div>

      <h2>Gate history</h2>
      <div className="scroll"><table>
        <thead><tr><th>When</th><th>Skill</th><th>Decision</th><th>Findings</th><th>Report</th></tr></thead>
        <tbody>{gates.map((e) => {
          const d = e.data as { report?: string; version?: string; findings?: string[]; live?: boolean };
          return (
            <tr key={e.seq}><td className="small mono">{e.ts.slice(0, 16).replace('T', ' ')}</td><td>{e.team}/{e.skill} <span className="muted">v{d.version}</span></td>
              <td><span className={`pill ${e.type === 'gate_passed' ? 'pass' : 'block'}`}>{e.type === 'gate_passed' ? 'passed' : 'blocked'}</span></td>
              <td className="small">{(d.findings ?? []).slice(0, 3).join('; ') || 'none'}</td>
              <td>{d.report && reg.reports.has(d.report) ? <Link className="mono small" href={`/reports/${d.report}`}>{d.report}</Link> : <span className="small muted">{d.live ? 'live demo' : ''}</span>}</td></tr>
          );
        })}</tbody>
      </table></div>

      <h2>Policy blocks</h2>
      <div className="scroll"><table>
        <thead><tr><th>Skill</th><th>Request</th><th>Denied</th></tr></thead>
        <tbody>{blocks.map((e) => {
          const d = e.data as unknown as ServedData;
          return <tr key={e.seq}><td>{e.team}/{e.skill}</td><td className="small">{d.input.slice(0, 140)}</td><td className="small mono">{d.denied.map((x) => `${x.tool} by ${x.layer} (${[...new Set(x.reasons)].join(', ')})`).join('; ')}</td></tr>;
        })}</tbody>
      </table></div>

      <h2>Recent requests</h2>
      {served.map((e) => {
        const d = e.data as unknown as ServedData;
        return (
          <details className="card" key={e.seq}>
            <summary><span className="mono small">{d.auditId}</span> {e.team}/{e.skill}: <span className="small">{d.input.slice(0, 140)}</span></summary>
            <p className="small"><b>Answer:</b> {d.answer}</p>
            <ol className="trace">{(d.trace ?? []).filter((t) => t.step > 0 || t.kind !== 'user').map((t, i) => (
              <li key={i} className={t.ok === false ? 'deny' : undefined}><span className="mono">{t.kind === 'tool' ? `${t.tool}(${JSON.stringify(t.args)})` : t.kind}</span><pre>{t.kind === 'tool' ? t.result : t.text}</pre></li>
            ))}</ol>
            <p className="small muted">tenant {d.tenant}, {d.writes} write(s), {d.rewritten} SQL rewrite(s), backend {d.backend}</p>
          </details>
        );
      })}
    </>
  );
}
