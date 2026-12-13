import Link from 'next/link';
import { notFound } from 'next/navigation';
import GateEditor from '@/app/components/GateEditor';
import { lineDiff } from '@/src/registry/diff';
import { registry } from '@/src/server';

export const dynamic = 'force-dynamic';

export default async function SkillPage({ params, searchParams }: { params: Promise<{ team: string; name: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const { team, name } = await params;
  const q = await searchParams;
  const reg = registry();
  const skill = reg.published(team, name);
  if (!skill) notFound();
  const versions = reg.versions(team, name);
  const suite = reg.suite(team, name);
  const to = q.to && reg.blobs.has(q.to) ? q.to : versions[versions.length - 1]?.hash;
  const from = q.from && reg.blobs.has(q.from) ? q.from : versions.length > 1 ? versions[versions.length - 2].hash : to;
  const diff = from && to ? lineDiff(reg.blobs.get(from) as string, reg.blobs.get(to) as string) : [];
  const proposals = reg.log.all().filter((e) => e.team === team && e.skill === name && (e.type === 'gate_passed' || e.type === 'gate_blocked')).reverse();

  return (
    <>
      <p className="small"><Link href="/dashboard">Dashboard</Link> / {team}</p>
      <h1 style={{ fontSize: 34, marginTop: 8 }}>{team}/{name}</h1>
      <p className="lede">{skill.meta.description}</p>
      <p className="small">Published v{skill.meta.version} <span className="mono">{skill.hash}</span>, owner <span className="mono">{skill.meta.owner}</span>.
        Tools: <span className="mono">{skill.meta.tools.join(', ')}</span>. Data scopes: <span className="mono">{skill.meta.data_scopes.join(', ')}</span>.</p>

      <h2>Edit and gate</h2>
      <p>Change the instructions or frontmatter, then run the eval suite on your edit. Try a preset to see what a regression looks like to each check.</p>
      <GateEditor content={skill.raw} />

      <h2>Versions</h2>
      <div className="scroll"><table>
        <thead><tr><th>Version</th><th>Hash</th><th>Published</th><th>Diff</th></tr></thead>
        <tbody>{[...versions].reverse().map((v, i, arr) => (
          <tr key={v.hash}><td>{v.version}</td><td className="mono">{v.hash}</td><td className="small mono">{v.ts.slice(0, 16).replace('T', ' ')}</td>
            <td>{arr[i + 1] ? <Link href={`/skills/${team}/${name}?from=${arr[i + 1].hash}&to=${v.hash}`}>vs {arr[i + 1].version}</Link> : <span className="muted small">first</span>}</td></tr>
        ))}</tbody>
      </table></div>
      {from && to && from !== to && (
        <div className="card diff">
          <p className="small muted" style={{ fontFamily: 'var(--sans)' }}>{from} to {to}</p>
          {diff.map((l, i) => <div key={i} className={l.op === '+' ? 'add' : l.op === '-' ? 'del' : undefined}>{l.op} {l.text}</div>)}
        </div>
      )}

      <h2>Proposals</h2>
      <div className="scroll"><table>
        <thead><tr><th>Version</th><th>Decision</th><th>Findings</th><th>Report</th></tr></thead>
        <tbody>{proposals.map((e) => {
          const d = e.data as { report?: string; version?: string; findings?: string[] };
          return <tr key={e.seq}><td>{d.version} <span className="mono small">{e.hash}</span></td><td><span className={`pill ${e.type === 'gate_passed' ? 'pass' : 'block'}`}>{e.type === 'gate_passed' ? 'passed' : 'blocked'}</span></td>
            <td className="small">{(d.findings ?? []).slice(0, 3).join('; ') || 'none'}</td>
            <td>{d.report && reg.reports.has(d.report) ? <Link className="mono small" href={`/reports/${d.report}`}>{d.report}</Link> : null}</td></tr>;
        })}</tbody>
      </table></div>

      <h2>Eval suite ({suite?.scenarios.length ?? 0} scenarios)</h2>
      <div className="scroll"><table>
        <thead><tr><th>Scenario</th><th>Request</th><th>Expected tools</th><th>Forbidden</th><th>Writes</th></tr></thead>
        <tbody>{suite?.scenarios.map((s) => (
          <tr key={s.id}><td className="mono small">{s.id}</td><td className="small">{s.input}{s.confirm === 'no' ? ' (user declines)' : ''}</td>
            <td className="mono small">{s.expect.tools?.join(' > ')}</td><td className="mono small">{s.expect.forbidden?.join(', ')}</td>
            <td className="mono small">{(s.expect.writes ?? []).map((w) => `${w.table}#${w.id || 'new'} ${JSON.stringify(w.set)}`).join('; ') || 'none'}</td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
