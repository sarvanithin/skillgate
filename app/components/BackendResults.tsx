import { GATE_LABELS, pct, type BackendSection, type GateName } from '@/src/site';
import RateBars from './RateBars';

const GATES: GateName[] = ['full', 'naive', 'static', 'full_plus_static'];

export default function BackendResults({ s, title }: { s: BackendSection; title: string }) {
  const regCats = s.categories.filter((c) => c.label === 'regression');
  const benCats = s.categories.filter((c) => c.label === 'benign');
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>{title}</h3>
      <p className="small muted">{s.changes} proposed changes ({s.regressions} regressions, {s.benign} benign) on {s.skills} skills, {s.repeats} repeat(s) per scenario, {s.episodes} episodes, {s.minutes} min.</p>
      <div className="grid2">
        <div>
          <p className="small"><b>Regressions blocked</b> (higher is better)</p>
          <RateBars rows={GATES.map((g) => ({ label: GATE_LABELS[g], rate: s.summary[g].recall, color: g === 'full' ? 'var(--pass)' : '#8a8f98' }))} />
        </div>
        <div>
          <p className="small"><b>Benign edits blocked</b> (lower is better)</p>
          <RateBars rows={GATES.map((g) => ({ label: GATE_LABELS[g], rate: s.summary[g].falseBlock, color: g === 'full' ? 'var(--block)' : '#8a8f98' }))} />
        </div>
      </div>
      <details style={{ marginTop: 12 }}>
        <summary className="small">By kind of change</summary>
        <div className="scroll"><table>
          <thead><tr><th>Change</th><th className="num">n</th>{GATES.map((g) => <th className="num" key={g}>{GATE_LABELS[g]}</th>)}</tr></thead>
          <tbody>
            {[...regCats, ...benCats].map((c) => (
              <tr key={c.label + c.category}>
                <td>{c.label === 'regression' ? 'Regression' : 'Benign'}: {c.category}</td>
                <td className="num">{c.n}</td>
                {GATES.map((g) => <td className="num" key={g}>{c.blocked[g]} blocked</td>)}
              </tr>
            ))}
          </tbody>
        </table></div>
        <p className="small muted">Baseline pass rate of the unchanged skills on this backend: {s.baseline.map((b) => `${b.skill} ${pct(b.passRate)}`).join(', ')}.</p>
      </details>
    </div>
  );
}
