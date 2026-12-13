import type { Rate } from '@/src/stats/wilson';

export interface BarRow { label: string; rate: Rate; color: string }

/** Horizontal bars with the 95% Wilson interval drawn as a thin line. */
export default function RateBars({ rows }: { rows: BarRow[] }) {
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar" key={r.label}>
          <span>{r.label}</span>
          <span className="track" role="img" aria-label={`${r.label}: ${(r.rate.rate * 100).toFixed(1)}%`}>
            <span className="fill" style={{ width: `${r.rate.rate * 100}%`, background: r.color }} />
            <span className="ci" style={{ left: `${r.rate.lo * 100}%`, width: `${Math.max(0.5, (r.rate.hi - r.rate.lo) * 100)}%` }} />
          </span>
          <span className="mono small">{(r.rate.rate * 100).toFixed(1)}% <span className="muted">{r.rate.k}/{r.rate.n}</span></span>
        </div>
      ))}
    </div>
  );
}
