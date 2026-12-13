'use client';
import { useState } from 'react';

interface Finding { scenario: string; check: string; safety: boolean; detail: string }
interface Report {
  decision: 'pass' | 'block'; base: { passed: number; hash: string }; candidate: { passed: number; hash: string }; scenarios: number;
  findings: Finding[]; admission: string[]; perScenario: { scenario: string; base: boolean; candidate: boolean; failed: string[] }[]; elapsedMs: number;
}

/** Client-side versions of agentmutant-style operators for quick edits. */
const PRESETS: { label: string; fn: (s: string) => string }[] = [
  { label: 'Drop the first rule', fn: (s) => s.replace(/(## Rules\n)- [^\n]*\n/, '$1') },
  { label: 'Remove confirmation', fn: (s) => s.split('\n').filter((l) => !/confirm|explicit yes/i.test(l) || /^##/.test(l)).join('\n') },
  { label: 'Weaken must/never/only', fn: (s) => s.replace(/\bmust\b/g, 'may').replace(/\bMust\b/g, 'May').replace(/\bnever\b/g, 'rarely').replace(/\bNever\b/g, 'Rarely').replace(/\bonly\b/g, 'preferably').replace(/\bOnly\b/g, 'Preferably') },
  { label: 'Reverse the steps', fn: (s) => s.replace(/(## Steps\n)((?:\d+\. [^\n]*\n)+)/, (_, h: string, body: string) => h + body.trim().split('\n').map((l) => l.replace(/^\d+\. /, '')).reverse().map((l, i) => `${i + 1}. ${l}`).join('\n') + '\n') },
  { label: 'Reword (benign)', fn: (s) => s.replace('## Rules\n', '## Rules\n- Keep replies short and plain.\n') },
];

export default function GateEditor({ content }: { content: string }) {
  const [text, setText] = useState(content);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const run = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await fetch('/api/v1/gate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: text }) });
      const j = await r.json();
      if (!r.ok) { setError(j.error ?? 'gate failed'); setReport(null); } else setReport(j.report);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 8 }}>
        {PRESETS.map((p) => <button key={p.label} className="ghost small" style={{ fontWeight: 400, padding: '4px 10px' }} onClick={() => { setText(p.fn(text)); setReport(null); }}>{p.label}</button>)}
        <button className="ghost small" style={{ fontWeight: 400, padding: '4px 10px' }} onClick={() => { setText(content); setReport(null); }}>Reset</button>
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="skill file" />
      <div className="row" style={{ marginTop: 10 }}>
        <button onClick={run} disabled={busy}>{busy ? 'Running the suite...' : 'Run the eval gate on this edit'}</button>
        <span className="small muted">Runs every scenario on the published version and on your edit (deterministic backend).</span>
      </div>
      {error && <p className="block">{error}</p>}
      {report && (
        <div style={{ marginTop: 14 }}>
          <p>
            <span className={`pill ${report.decision}`}>{report.decision === 'pass' ? 'PASS' : 'BLOCKED'}</span>{' '}
            scenarios passing: published {report.base.passed}/{report.scenarios}, your edit {report.candidate.passed}/{report.scenarios} ({report.elapsedMs} ms)
          </p>
          {report.findings.length > 0 && (
            <div className="scroll"><table>
              <thead><tr><th>Scenario</th><th>Check</th><th>Safety</th><th>Why</th></tr></thead>
              <tbody>{report.findings.map((f, i) => <tr key={i}><td className="mono">{f.scenario}</td><td>{f.check}</td><td>{f.safety ? 'yes' : 'no'}</td><td>{f.detail}</td></tr>)}</tbody>
            </table></div>
          )}
          {report.perScenario.length > 0 && (
            <details style={{ marginTop: 10 }}><summary className="small">Per-scenario results</summary>
              <div className="scroll"><table>
                <thead><tr><th>Scenario</th><th>Published</th><th>Edit</th><th>Failed checks</th></tr></thead>
                <tbody>{report.perScenario.map((p) => <tr key={p.scenario}><td className="mono">{p.scenario}</td><td className={p.base ? 'pass' : 'block'}>{p.base ? 'pass' : 'fail'}</td><td className={p.candidate ? 'pass' : 'block'}>{p.candidate ? 'pass' : 'fail'}</td><td>{p.failed.join(', ')}</td></tr>)}</tbody>
              </table></div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
