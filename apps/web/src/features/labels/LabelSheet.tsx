import { createPortal } from 'react-dom';
import type { BarcodeSymbology } from '@storefront/domain';
import { BarcodeSvg } from '../../components/BarcodeSvg';
import type { LabelItem, Preset } from './labels-model';

type Look = { preset: Preset; format: BarcodeSymbology; price: boolean; sku: boolean; fmt: (n: number) => string };

export function Label({ item, preset, format, price, sku, fmt }: Look & { item: LabelItem }) {
  const v = item.variant;
  return <div className="sf-l2-label" style={{ width: preset.width + 'mm', height: preset.height + 'mm' }}>
    <strong>{item.product.name}{v.name !== 'Default' ? ' — ' + v.name : ''}</strong>
    {price ? <span>{fmt(v.priceMinor)}</span> : null}
    <BarcodeSvg value={v.barcode ?? ''} symbology={format} height={18} />
    {sku ? <small>SKU: {v.sku}</small> : null}
  </div>;
}

/** Hidden until printing: the `.sf-l2-print` CSS shows only this, at actual size. */
export function PrintPortal({ pages, ...look }: Look & { pages: LabelItem[][] }) {
  const { preset } = look;
  return createPortal(
    <div className="sf-l2-print" aria-hidden="true">
      <style>{'@media print { @page { size: ' + preset.page + '; margin: ' + preset.margin + 'mm; } }'}</style>
      {pages.map((page, i) => <div key={i} className="sf-l2-page" style={{ gridTemplateColumns: 'repeat(' + preset.cols + ', ' + preset.width + 'mm)', gap: preset.cols === 1 ? 0 : '2mm' }}>
        {page.map((item, j) => <Label key={j} item={item} {...look} />)}
      </div>)}
    </div>, document.body);
}
