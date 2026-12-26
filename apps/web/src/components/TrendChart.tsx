import { useId, useMemo, useState, type KeyboardEvent } from 'react';

export type TrendPoint = { key: string; label: string; value: number; compare?: number | null };

/**
 * Bar chart of one measure per day, with the previous period drawn as a line behind it.
 * Pointer, touch and keyboard all reach every value (arrow keys, Home, End), the active day is announced,
 * and a hidden table carries the same figures for screen readers.
 */
export function TrendChart({ points, format, axis, measure, compareLabel = 'Previous period', height = 220 }: {
  points: TrendPoint[]; format: (v: number) => string; axis: (v: number) => string; measure: string; compareLabel?: string; height?: number;
}) {
  const id = useId();
  const [active, setActive] = useState<number | null>(null);
  const W = 720, padL = 52, padR = 8, padT = 12, padB = 28;
  const hasCompare = points.some((p) => p.compare !== null && p.compare !== undefined);
  const max = useMemo(() => {
    const m = Math.max(1, ...points.map((p) => Math.max(p.value, p.compare ?? 0)));
    const pow = 10 ** Math.floor(Math.log10(m));
    return Math.ceil(m / pow * 2) / 2 * pow; // round the top gridline up to 1, 1.5, 2, 2.5 ... times a power of ten
  }, [points]);
  const innerW = W - padL - padR, innerH = height - padT - padB;
  const slot = innerW / Math.max(1, points.length);
  const barW = Math.min(36, slot * 0.64);
  const x = (i: number) => padL + slot * i + slot / 2;
  const y = (v: number) => padT + innerH - (v / max) * innerH;
  const every = Math.max(1, Math.ceil(points.length / 10));
  const line = points.map((p, i) => (p.compare === null || p.compare === undefined ? null : `${x(i)},${y(p.compare)}`)).filter(Boolean);
  const pt = active !== null ? points[active] : null;

  const onKey = (e: KeyboardEvent) => {
    if (!points.length) return;
    const last = points.length - 1;
    const next = e.key === 'ArrowRight' ? Math.min(last, (active ?? -1) + 1) : e.key === 'ArrowLeft' ? Math.max(0, (active ?? 1) - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (e.key === 'Escape') { setActive(null); return; }
    if (next === null) return;
    e.preventDefault(); setActive(next);
  };

  return (
    <figure className="trend" style={{ margin: 0 }}>
      <div className="trend-plot" tabIndex={0} role="group" aria-label={`${measure} by day. Use the arrow keys to read each day.`} onKeyDown={onKey} onBlur={() => setActive(null)}>
        <svg viewBox={`0 0 ${W} ${height}`} width="100%" height={height} preserveAspectRatio="none" aria-hidden onPointerLeave={() => setActive(null)}>
          {[0, 0.5, 1].map((t) => (
            <g key={t}>
              <line x1={padL} x2={W - padR} y1={y(max * t)} y2={y(max * t)} className="trend-grid" />
              <text x={padL - 8} y={y(max * t) + 4} textAnchor="end" className="trend-axis">{axis(max * t)}</text>
            </g>
          ))}
          {points.map((p, i) => (
            <g key={p.key} onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
              <rect x={padL + slot * i} y={padT} width={slot} height={innerH} fill="transparent" />
              <rect x={x(i) - barW / 2} y={y(p.value)} width={barW} height={Math.max(2, padT + innerH - y(p.value))} rx={5} className={active === i ? 'trend-bar trend-bar-on' : 'trend-bar'} />
              {i % every === 0 ? <text x={x(i)} y={height - 8} textAnchor="middle" className="trend-axis">{p.label}</text> : null}
            </g>
          ))}
          {hasCompare && line.length > 1 ? <polyline points={line.join(' ')} className="trend-compare" fill="none" /> : null}
          {hasCompare ? points.map((p, i) => (p.compare === null || p.compare === undefined ? null : <circle key={p.key} cx={x(i)} cy={y(p.compare)} r={active === i ? 4 : 2.5} className="trend-dot" />)) : null}
        </svg>
        {pt ? (
          <div className="trend-tip" style={{ left: `${(x(active!) / W) * 100}%` }} aria-hidden>
            <strong>{pt.label}</strong>
            <span>{format(pt.value)}</span>
            {pt.compare !== null && pt.compare !== undefined ? <small>{compareLabel}: {format(pt.compare)}</small> : null}
          </div>
        ) : null}
      </div>
      <div className="sf-sr-only" role="status" aria-live="polite">{pt ? `${pt.label}: ${format(pt.value)}${pt.compare != null ? `, ${compareLabel} ${format(pt.compare)}` : ''}` : ''}</div>
      <figcaption className="trend-legend">
        <span><i className="trend-key trend-key-bar" />{measure}</span>
        {hasCompare ? <span><i className="trend-key trend-key-line" />{compareLabel}</span> : null}
      </figcaption>
      <div className="sf-sr-only"><table aria-labelledby={id}>
        <caption id={id}>{measure} by day</caption>
        <thead><tr><th scope="col">Day</th><th scope="col">{measure}</th>{hasCompare ? <th scope="col">{compareLabel}</th> : null}</tr></thead>
        <tbody>{points.map((p) => <tr key={p.key}><th scope="row">{p.label}</th><td>{format(p.value)}</td>{hasCompare ? <td>{p.compare != null ? format(p.compare) : '—'}</td> : null}</tr>)}</tbody>
      </table></div>
    </figure>
  );
}
