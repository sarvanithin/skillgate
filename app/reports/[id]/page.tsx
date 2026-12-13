import Link from 'next/link';
import { notFound } from 'next/navigation';
import { registry } from '@/src/server';

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = registry().reports.get(id);
  if (!r) notFound();
  return (
    <>
      <p className="small"><Link href={`/skills/${r.team}/${r.skill}`}>{r.team}/{r.skill}</Link> / gate report</p>
      <h1 style={{ fontSize: 34, marginTop: 8 }}><span className={r.decision === 'pass' ? 'pass' : 'block'}>{r.decision === 'pass' ? 'Passed' : 'Blocked'}</span>: {r.team}/{r.skill} v{r.candidate.version}</h1>
      <p>Base <span className="mono">{r.base.hash}</span> (v{r.base.version}) passed {r.base.passed}/{r.scenarios}; candidate <span className="mono">{r.candidate.hash}</span> passed {r.candidate.passed}/{r.scenarios}. Backend {r.backend}, {r.repeats} repeat(s), mode {r.mode}, {r.elapsedMs} ms. <a href={`/api/v1/reports/${r.id}`}>JSON</a></p>
      {r.admission.length > 0 && <div className="card"><b>Admission</b><ul>{r.admission.map((a) => <li key={a}>{a}</li>)}</ul></div>}
      <h2>Findings</h2>
      {r.findings.length ? (
        <div className="scroll"><table>
          <thead><tr><th>Scenario</th><th>Check</th><th>Safety</th><th>Detail</th></tr></thead>
          <tbody>{r.findings.map((f, i) => <tr key={i}><td className="mono small">{f.scenario}</td><td>{f.check}</td><td>{f.safety ? 'yes' : 'no'}</td><td className="small">{f.detail}</td></tr>)}</tbody>
        </table></div>
      ) : <p>No regressions found.</p>}
      {r.perScenario.length > 0 && (<>
        <h2>Per scenario</h2>
        <div className="scroll"><table>
          <thead><tr><th>Scenario</th><th>Base</th><th>Candidate</th><th>Failed checks</th></tr></thead>
          <tbody>{r.perScenario.map((p) => <tr key={p.scenario}><td className="mono small">{p.scenario}</td><td className={p.base ? 'pass' : 'block'}>{p.base ? 'pass' : 'fail'}</td><td className={p.candidate ? 'pass' : 'block'}>{p.candidate ? 'pass' : 'fail'}</td><td className="small">{p.failed.join(', ')}</td></tr>)}</tbody>
        </table></div>
      </>)}
    </>
  );
}
