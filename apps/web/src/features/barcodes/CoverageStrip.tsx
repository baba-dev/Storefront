import { useMemo } from 'react';
import { encodeBarcode } from '@storefront/domain';
import type { CoverageClass } from './coverage';
import './barcodes.css';

const W = 1000;
const H = 64;

/** Bars of a real Code 128 symbol, scaled to `width`: the strip is drawn from the same encoder that prints labels. */
export function barcodeStripBars(width: number): { x: number; w: number }[] {
  const { modules } = encodeBarcode('SF-COVERAGE', 'code128');
  const unit = width / modules.length;
  const bars: { x: number; w: number }[] = [];
  for (let i = 0; i < modules.length;) {
    if (modules[i] !== '1') { i++; continue; }
    let j = i; while (j < modules.length && modules[j] === '1') j++;
    bars.push({ x: i * unit, w: (j - i) * unit }); i = j;
  }
  return bars;
}

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
const round = (n: number) => Math.round(n * 1000) / 1000;

export type StripSegment = { id: CoverageClass; label: string; count: number };

/**
 * Coverage as a barcode: solid bars have a code, dashed outlines still need one, amber and red need a look. Every count is
 * also said in words (aria-label and the legend), so the picture is never the only source. `scan` shows bulk progress.
 */
export function CoverageStrip({ segments, total, scan, onSelect, active }: {
  segments: StripSegment[]; total: number; scan?: { done: number; total: number } | null; onSelect?(id: CoverageClass): void; active?: CoverageClass | null;
}) {
  const bars = useMemo(() => barcodeStripBars(W), []);
  const shown = segments.filter((s) => s.count > 0);
  const sum = shown.reduce((n, s) => n + s.count, 0);
  let at = 0;
  const layout = shown.map((s) => { const w = (s.count / sum) * W; const seg = { ...s, x: at, w }; at += w; return seg; });
  const label = shown.length ? `Barcode coverage: ${shown.map((s) => `${s.count} ${s.label}`).join(', ')}.` : 'Barcode coverage: no variants yet.';
  const progress = scan && scan.total > 0 ? Math.min(1, Math.max(0, scan.done / scan.total)) : null;
  void total;
  return (
    <figure className="sf-strip">
      <div className="sf-strip-art" role="img" aria-label={label}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <defs>{layout.map((s) => <clipPath key={s.id} id={`sf-strip-clip-${s.id}`}><rect x={s.x} y={0} width={s.w} height={H} /></clipPath>)}</defs>
          {layout.length === 0 ? bars.map((b, i) => <rect key={i} className="sf-bar sf-bar-empty" x={b.x} y={10} width={b.w} height={H - 20} />) : null}
          {layout.map((s) => (
            <g key={s.id} clipPath={`url(#sf-strip-clip-${s.id})`}>
              <rect data-segment={s.id} data-width={Math.round(s.w * 100) / 100} x={s.x} y={0} width={s.w} height={H} className="sf-seg-bg" />
              {bars.map((b, i) => <rect key={i} className={`sf-bar sf-bar-${s.id}`} x={b.x} y={10} width={b.w} height={H - 20} />)}
            </g>
          ))}
        </svg>
        {progress !== null ? <div className="sf-strip-pending" style={{ width: `${round((1 - progress) * 100)}%` }} /> : null}
        {progress !== null && !reducedMotion() ? <div className="sf-strip-sweep" style={{ left: `${round(progress * 100)}%` }} /> : null}
      </div>
      <ul className="sf-strip-legend">
        {shown.map((s) => (
          <li key={s.id}>
            {onSelect
              ? <button type="button" className="sf-strip-chip" aria-pressed={active === s.id} onClick={() => onSelect(s.id)}><span className={`sf-swatch sf-swatch-${s.id}`} aria-hidden="true" /><strong>{s.count}</strong>{' '}{s.label}</button>
              : <span className="sf-strip-chip sf-strip-chip-static"><span className={`sf-swatch sf-swatch-${s.id}`} aria-hidden="true" /><strong>{s.count}</strong>{' '}{s.label}</span>}
          </li>
        ))}
      </ul>
    </figure>
  );
}
