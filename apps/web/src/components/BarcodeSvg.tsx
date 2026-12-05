import { useMemo } from 'react';
import { barcodeQuietZones, encodeBarcode, type BarcodeSymbology, type EncodedBarcode } from '@storefront/domain';

type BarRun = { x: number; width: number; guard: boolean };

function buildBarRuns(encoded: EncodedBarcode): BarRun[] {
  const { modules, guardIndices } = encoded;
  const runs: BarRun[] = [];
  let i = 0;
  while (i < modules.length) {
    if (modules[i] !== '1') {
      i += 1;
      continue;
    }
    const isGuard = guardIndices.has(i);
    let j = i + 1;
    while (j < modules.length && modules[j] === '1' && guardIndices.has(j) === isGuard) {
      j += 1;
    }
    runs.push({ x: i, width: j - i, guard: isGuard });
    i = j;
  }
  return runs;
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function BarcodeSvg({
  value,
  symbology = 'auto',
  height = 46,
  showText = true,
  className,
  style,
}: {
  value: string;
  symbology?: BarcodeSymbology;
  height?: number;
  showText?: boolean;
  className?: string;
  style?: React.CSSProperties;
}) {
  const layout = useMemo(() => {
    try {
      const encoded = encodeBarcode(value, symbology);
      const runs = buildBarRuns(encoded);
      const isGs1Split = encoded.format === 'ean13' || encoded.format === 'ean8';
      const [quietLeft, quietRight] = barcodeQuietZones(encoded.format);
      const vbWidth = encoded.modules.length + quietLeft + quietRight;
      const barTop = 2;
      const textBand = showText ? 14 : 2;
      const baseBarH = Math.max(18, height);
      const guardBarH = isGs1Split && showText ? baseBarH + 5 : baseBarH;
      const vbHeight = barTop + Math.max(baseBarH, guardBarH) + (showText ? 11 : 2);
      return { encoded, runs, quietLeft, vbWidth, barTop, baseBarH, guardBarH, vbHeight, textBand, isGs1Split };
    } catch {
      return null;
    }
  }, [value, symbology, height, showText]);

  if (!layout) {
    return (
      <div className={className} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11, color: '#111', ...style }}>
        Invalid barcode
      </div>
    );
  }

  const { encoded, runs, quietLeft, vbWidth, barTop, baseBarH, guardBarH, vbHeight, isGs1Split } = layout;
  const textY = barTop + baseBarH + 10;

  return (
    <svg
      role="img"
      aria-label={`Barcode ${encoded.value} (${encoded.format.toUpperCase()})`}
      viewBox={`0 0 ${vbWidth} ${vbHeight}`}
      preserveAspectRatio="xMidYMid meet"
      shapeRendering="crispEdges"
      className={className}
      style={{ display: 'block', width: '100%', height: 'auto', background: '#fff', ...style }}
    >
      <rect x={0} y={0} width={vbWidth} height={vbHeight} fill="#fff" />
      {runs.map((r, idx) => (
        <rect
          key={idx}
          x={quietLeft + r.x}
          y={barTop}
          width={r.width}
          height={r.guard ? guardBarH : baseBarH}
          fill="#000"
        />
      ))}
      {showText ? (
        isGs1Split && encoded.format === 'ean13' ? (
          <g fill="#000" fontFamily="ui-monospace, monospace" fontSize="10" fontWeight="600">
            <text x={quietLeft - 5} y={textY} textAnchor="middle">{encoded.value[0]}</text>
            <text x={quietLeft + 24} y={textY} textAnchor="middle" letterSpacing="1.1">{encoded.value.slice(1, 7)}</text>
            <text x={quietLeft + 71} y={textY} textAnchor="middle" letterSpacing="1.1">{encoded.value.slice(7, 13)}</text>
          </g>
        ) : isGs1Split && encoded.format === 'ean8' ? (
          <g fill="#000" fontFamily="ui-monospace, monospace" fontSize="10" fontWeight="600">
            <text x={quietLeft + 17} y={textY} textAnchor="middle" letterSpacing="1.1">{encoded.value.slice(0, 4)}</text>
            <text x={quietLeft + 50} y={textY} textAnchor="middle" letterSpacing="1.1">{encoded.value.slice(4, 8)}</text>
          </g>
        ) : (
          <text
            x={vbWidth / 2}
            y={textY}
            textAnchor="middle"
            fill="#000"
            fontFamily="ui-monospace, monospace"
            fontSize="9.5"
            fontWeight="600"
            letterSpacing="0.8"
          >
            {encoded.value}
          </text>
        )
      ) : null}
    </svg>
  );
}

/** Builds a self-contained SVG file string for standalone vector label export. */
export function buildStandaloneBarcodeSvg(
  value: string,
  opts: { symbology?: BarcodeSymbology; title?: string; priceLabel?: string; sku?: string } = {},
): string {
  const encoded = encodeBarcode(value, opts.symbology ?? 'auto');
  const runs = buildBarRuns(encoded);
  const [quietLeft, quietRight] = barcodeQuietZones(encoded.format);
  const vbWidth = encoded.modules.length + quietLeft + quietRight;
  const headerH = opts.title ? 16 : 4;
  const barTop = headerH + 2;
  const barH = 44;
  const guardH = encoded.format === 'ean13' || encoded.format === 'ean8' ? barH + 5 : barH;
  const footerH = opts.priceLabel || opts.sku ? 14 : 0;
  const vbHeight = barTop + guardH + 14 + footerH;
  const rects = runs
    .map((r) => `<rect x="${quietLeft + r.x}" y="${barTop}" width="${r.width}" height="${r.guard ? guardH : barH}" fill="#000"/>`)
    .join('');

  const textY = barTop + barH + 10;
  let digitsSvg = `<text x="${vbWidth / 2}" y="${textY}" text-anchor="middle" fill="#000" font-family="monospace" font-size="9.5" font-weight="600">${escapeXml(encoded.value)}</text>`;
  if (encoded.format === 'ean13') {
    digitsSvg =
      `<text x="${quietLeft - 5}" y="${textY}" text-anchor="middle" fill="#000" font-family="monospace" font-size="10" font-weight="600">${escapeXml(encoded.value[0]!)}</text>` +
      `<text x="${quietLeft + 24}" y="${textY}" text-anchor="middle" fill="#000" font-family="monospace" font-size="10" font-weight="600">${escapeXml(encoded.value.slice(1, 7))}</text>` +
      `<text x="${quietLeft + 71}" y="${textY}" text-anchor="middle" fill="#000" font-family="monospace" font-size="10" font-weight="600">${escapeXml(encoded.value.slice(7, 13))}</text>`;
  }

  const titleSvg = opts.title
    ? `<text x="${vbWidth / 2}" y="12" text-anchor="middle" fill="#000" font-family="sans-serif" font-size="9" font-weight="700">${escapeXml(opts.title.slice(0, 32))}</text>`
    : '';
  const metaText = [opts.sku ? `SKU: ${opts.sku}` : '', opts.priceLabel ?? ''].filter(Boolean).join(' · ');
  const metaSvg = metaText
    ? `<text x="${vbWidth / 2}" y="${vbHeight - 4}" text-anchor="middle" fill="#111" font-family="sans-serif" font-size="9" font-weight="700">${escapeXml(metaText)}</text>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vbWidth} ${vbHeight}" width="${vbWidth * 2.5}" height="${vbHeight * 2.5}" shape-rendering="crispEdges"><rect x="0" y="0" width="${vbWidth}" height="${vbHeight}" fill="#fff"/>${titleSvg}${rects}${digitsSvg}${metaSvg}</svg>`;
}
