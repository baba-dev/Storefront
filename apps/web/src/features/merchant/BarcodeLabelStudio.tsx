import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Printer, Sparkles } from 'lucide-react';
import { encodeBarcode, padToEan13, type BarcodeSymbology } from '@storefront/domain';
import { Banner, Button, Checkbox, Dialog, Field, Input, Select, StatusBadge, useToast } from '@storefront/ui';
import type { Product, Variant } from '../../api';
import { BarcodeSvg, buildStandaloneBarcodeSvg } from '../../components/BarcodeSvg';
import { useMoney } from '../../components/useMoney';
import { useSession } from '../../state/session';
import { describeError } from '../../lib/errors';

type LabelPresetId =
  | 'thermal_50_25'
  | 'thermal_38_25'
  | 'thermal_60_40'
  | 'a4_24'
  | 'a4_40'
  | 'letter_30'
  | 'shelf_14';

type LabelStyleId = 'classic' | 'compact' | 'minimal' | 'warehouse';

type LabelPreset = {
  id: LabelPresetId;
  label: string;
  widthMm: number;
  heightMm: number;
  cols: number;
  gapMm: number;
  isRoll: boolean;
  pageCss: string;
  barHeight: number;
};

const LABEL_PRESETS: Record<LabelPresetId, LabelPreset> = {
  thermal_50_25: {
    id: 'thermal_50_25',
    label: 'Thermal Roll · 50 × 25 mm (2" × 1")',
    widthMm: 50,
    heightMm: 25,
    cols: 1,
    gapMm: 0,
    isRoll: true,
    pageCss: '50mm 25mm',
    barHeight: 34,
  },
  thermal_38_25: {
    id: 'thermal_38_25',
    label: 'Thermal Roll · 38 × 25 mm (1.5" × 1")',
    widthMm: 38,
    heightMm: 25,
    cols: 1,
    gapMm: 0,
    isRoll: true,
    pageCss: '38mm 25mm',
    barHeight: 30,
  },
  thermal_60_40: {
    id: 'thermal_60_40',
    label: 'Thermal Roll · 60 × 40 mm',
    widthMm: 60,
    heightMm: 40,
    cols: 1,
    gapMm: 0,
    isRoll: true,
    pageCss: '60mm 40mm',
    barHeight: 50,
  },
  a4_24: {
    id: 'a4_24',
    label: 'A4 Sheet · 24 labels (3 × 8 · 63.5 × 33.9 mm)',
    widthMm: 63.5,
    heightMm: 33.9,
    cols: 3,
    gapMm: 3,
    isRoll: false,
    pageCss: 'A4 portrait',
    barHeight: 42,
  },
  a4_40: {
    id: 'a4_40',
    label: 'A4 Sheet · 40 labels (4 × 10 · 48 × 25.4 mm)',
    widthMm: 48,
    heightMm: 25.4,
    cols: 4,
    gapMm: 2.5,
    isRoll: false,
    pageCss: 'A4 portrait',
    barHeight: 32,
  },
  letter_30: {
    id: 'letter_30',
    label: 'US Letter · 30 labels (3 × 10 · 66.7 × 25.4 mm)',
    widthMm: 66.7,
    heightMm: 25.4,
    cols: 3,
    gapMm: 3,
    isRoll: false,
    pageCss: 'letter portrait',
    barHeight: 34,
  },
  shelf_14: {
    id: 'shelf_14',
    label: 'A4 Shelf Tags · 14 tags (2 × 7 · 90 × 35 mm)',
    widthMm: 90,
    heightMm: 35,
    cols: 2,
    gapMm: 4,
    isRoll: false,
    pageCss: 'A4 portrait',
    barHeight: 46,
  },
};

type LabelItem = {
  product: Product;
  variant: Variant;
};

function StickerCard({
  item,
  preset,
  styleId,
  symbology,
  orgName,
  showBrand,
  showPrice,
  showSku,
  showUnit,
  showBorder,
  fmt,
  isPrint = false,
}: {
  item: LabelItem;
  preset: LabelPreset;
  styleId: LabelStyleId;
  symbology: BarcodeSymbology;
  orgName: string;
  showBrand: boolean;
  showPrice: boolean;
  showSku: boolean;
  showUnit: boolean;
  showBorder: boolean;
  fmt: (minor: number) => string;
  isPrint?: boolean;
}) {
  const { product, variant } = item;
  const rawCode = variant.barcode || variant.sku;
  const headerKicker = product.brand || orgName;
  const variantSuffix = variant.name && variant.name !== 'Default' ? ` — ${variant.name}` : '';
  const fullTitle = `${product.name}${variantSuffix}`;
  const sizeScale = preset.widthMm <= 42 ? 0.88 : 1;

  const boxStyle: React.CSSProperties = isPrint
    ? {
        width: `${preset.widthMm}mm`,
        height: `${preset.heightMm}mm`,
        padding: preset.widthMm <= 42 ? '1.5mm 2mm' : '2mm 2.5mm',
        ...(preset.isRoll ? { pageBreakAfter: 'always' } : {}),
      }
    : {
        width: `${Math.round(preset.widthMm * 3.8)}px`,
        minHeight: `${Math.round(preset.heightMm * 3.8)}px`,
      };

  const compact = styleId === 'compact';
  const warehouse = styleId === 'warehouse';

  return (
    <div
      className="sf-barcode-label"
      data-style={styleId}
      data-bordered={showBorder ? 'true' : 'false'}
      style={{
        ...boxStyle,
        borderWidth: showBorder ? 1 : 0,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          {showBrand && headerKicker && !compact ? (
            <div style={{ fontSize: 9 * sizeScale, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.06em', color: '#475569', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {headerKicker}
            </div>
          ) : null}
          <div
            className="lbl-title"
            style={{
              fontSize: (compact ? 10.5 : 11.5) * sizeScale,
              fontWeight: 700,
              lineHeight: 1.15,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {fullTitle}
          </div>
        </div>
        {showPrice && !warehouse ? (
          <div style={{ fontSize: (compact ? 12 : 13.5) * sizeScale, fontWeight: 800, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
            {fmt(variant.priceMinor)}
          </div>
        ) : null}
      </div>

      <div style={{ margin: '2px 0', width: '100%' }}>
        <BarcodeSvg value={rawCode} symbology={symbology} height={warehouse ? preset.barHeight + 8 : preset.barHeight} />
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 9 * sizeScale, color: '#334155', gap: 6 }}>
        {showSku ? (
          <span className="mono" style={{ fontWeight: warehouse ? 700 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            SKU: {variant.sku}
          </span>
        ) : <span />}
        <span style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
          {warehouse && showPrice ? fmt(variant.priceMinor) : ''}
          {showUnit && variant.unit ? `${warehouse && showPrice ? ' · ' : ''}${variant.unit}` : ''}
          {variant.taxMode === 'inclusive' && showPrice ? ' · Incl. tax' : ''}
        </span>
      </div>
    </div>
  );
}

export function BarcodeLabelStudio({
  products,
  selectedProductIds,
  open,
  onClose,
}: {
  products: Product[];
  selectedProductIds: Set<string>;
  open: boolean;
  onClose: () => void;
}) {
  const { api, me, can } = useSession();
  const { fmt } = useMoney();
  const qc = useQueryClient();
  const toast = useToast();
  const canWrite = can('catalog:write');

  const stores = useQuery({ queryKey: ['stores'], queryFn: () => api.listStores(), enabled: open, staleTime: 60_000 });
  const [storeId, setStoreId] = useState('');
  const inventory = useQuery({
    queryKey: ['inventory', storeId],
    queryFn: () => api.listInventory(storeId),
    enabled: open && Boolean(storeId),
    staleTime: 15_000,
  });

  const [presetId, setPresetId] = useState<LabelPresetId>('thermal_50_25');
  const [styleId, setStyleId] = useState<LabelStyleId>('classic');
  const [symbology, setSymbology] = useState<BarcodeSymbology>('ean13');
  const [showBrand, setShowBrand] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [showSku, setShowSku] = useState(true);
  const [showUnit, setShowUnit] = useState(true);
  const [showBorder, setShowBorder] = useState(true);
  const [filter, setFilter] = useState('');
  const [busyGen, setBusyGen] = useState(false);

  useEffect(() => {
    if (!storeId && stores.data?.[0]?.id) setStoreId(stores.data[0].id);
  }, [storeId, stores.data]);

  const allItems = useMemo<LabelItem[]>(() => {
    const scope = selectedProductIds.size > 0
      ? products.filter((p) => selectedProductIds.has(p.id))
      : products;
    return scope.flatMap((product) => product.variants.map((variant) => ({ product, variant })));
  }, [products, selectedProductIds]);

  const [copies, setCopies] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!open) return;
    const init: Record<string, number> = {};
    allItems.forEach((it, idx) => {
      init[it.variant.id] = selectedProductIds.size > 0 || idx < 24 ? 1 : 0;
    });
    setCopies(init);
  }, [open, selectedProductIds.size]);

  const visibleItems = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(({ product, variant }) =>
      product.name.toLowerCase().includes(q)
      || variant.name.toLowerCase().includes(q)
      || variant.sku.toLowerCase().includes(q)
      || (variant.barcode ?? '').toLowerCase().includes(q)
    );
  }, [allItems, filter]);

  const preset = LABEL_PRESETS[presetId];
  const orgName = me?.organization?.name ?? '';
  const MAX_PRINT_LABELS = 500;

  const { printQueue, totalRequested } = useMemo(() => {
    const out: LabelItem[] = [];
    let total = 0;
    for (const item of allItems) {
      const count = Math.min(MAX_PRINT_LABELS, Math.max(0, copies[item.variant.id] ?? 0));
      total += count;
      for (let k = 0; k < count && out.length < MAX_PRINT_LABELS; k += 1) out.push(item);
    }
    return { printQueue: out, totalRequested: total };
  }, [allItems, copies]);

  const missingInQueue = useMemo(
    () => allItems.filter((it) => !it.variant.barcode && ((copies[it.variant.id] ?? 0) > 0 || selectedProductIds.size > 0)),
    [allItems, copies, selectedProductIds.size],
  );

  const shortNumericInQueue = useMemo(
    () =>
      symbology === 'ean13'
        ? allItems
            .filter((it) => (copies[it.variant.id] ?? 0) > 0 && Boolean(it.variant.barcode && /^\d{1,12}$/.test(it.variant.barcode.trim())))
            .map((it) => ({ item: it, padded: padToEan13(it.variant.barcode!.trim()).ean13 }))
            .filter((x) => x.padded !== x.item.variant.barcode)
        : [],
    [allItems, copies, symbology],
  );

  const padShortBarcodes = async () => {
    if (shortNumericInQueue.length === 0) return;
    setBusyGen(true);
    try {
      const res = await api.associateBarcodes(
        shortNumericInQueue.map((x) => ({ variantId: x.item.variant.id, barcode: x.padded })),
        { overwriteExisting: true },
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['products'] }),
        qc.invalidateQueries({ queryKey: ['catalog'] }),
      ]);
      toast.show(`Normalized ${res.assigned.length} barcode${res.assigned.length === 1 ? '' : 's'} to 13-digit EAN-13`);
    } catch (e) {
      toast.show(describeError(e).message, 'danger');
    } finally {
      setBusyGen(false);
    }
  };

  const generateBarcodesFor = async (targets: LabelItem[]) => {
    if (targets.length === 0) return;
    setBusyGen(true);
    try {
      const res = await api.associateBarcodes(
        targets.map((t) => ({ variantId: t.variant.id, autoGenerate: true })),
        { overwriteExisting: false },
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['products'] }),
        qc.invalidateQueries({ queryKey: ['catalog'] }),
      ]);
      toast.show(`Generated ${res.assigned.length} EAN-13 barcode${res.assigned.length === 1 ? '' : 's'}`);
    } catch (e) {
      toast.show(describeError(e).message, 'danger');
    } finally {
      setBusyGen(false);
    }
  };

  const applyStockCopies = () => {
    const stockMap = new Map((inventory.data ?? []).map((s) => [s.variantId, s.onHand]));
    const next: Record<string, number> = {};
    for (const item of allItems) {
      next[item.variant.id] = Math.max(0, stockMap.get(item.variant.id) ?? 0);
    }
    setCopies(next);
  };

  const downloadSampleSvg = () => {
    const sample = printQueue[0] ?? visibleItems[0];
    if (!sample) return;
    const rawCode = sample.variant.barcode || sample.variant.sku;
    const svg = buildStandaloneBarcodeSvg(rawCode, {
      symbology,
      title: sample.product.name,
      priceLabel: showPrice ? fmt(sample.variant.priceMinor) : undefined,
      sku: showSku ? sample.variant.sku : undefined,
    });
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sample.variant.sku.replace(/[^a-zA-Z0-9_-]/g, '_')}-barcode.svg`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const pageCssText = preset.isRoll
    ? `@media print { @page { size: ${preset.pageCss}; margin: 0; } }`
    : `@media print { @page { size: ${preset.pageCss}; margin: 8mm; } }`;

  const printPortal = open && printQueue.length > 0 && typeof document !== 'undefined'
    ? createPortal(
        <>
          <style>{pageCssText}</style>
          <div className="label-sheet" aria-hidden="true">
            <div
              className="label-sheet-grid"
              style={
                preset.isRoll
                  ? { display: 'block' }
                  : {
                      gridTemplateColumns: `repeat(${preset.cols}, ${preset.widthMm}mm)`,
                      gap: `${preset.gapMm}mm`,
                    }
              }
            >
              {printQueue.map((item, idx) => (
                <StickerCard
                  key={`${item.variant.id}-${idx}`}
                  item={item}
                  preset={preset}
                  styleId={styleId}
                  symbology={symbology}
                  orgName={orgName}
                  showBrand={showBrand}
                  showPrice={showPrice}
                  showSku={showSku}
                  showUnit={showUnit}
                  showBorder={showBorder}
                  fmt={fmt}
                  isPrint
                />
              ))}
            </div>
          </div>
        </>,
        document.body,
      )
    : null;

  return (
    <>
      <Dialog
        wide
        open={open}
        onClose={onClose}
        title="Barcode & sticker label studio"
        description="Design scannable EAN-13 / Code-128 sticker sheets or thermal roll labels, auto-generate missing barcodes, and print."
        footer={(
          <>
            <Button variant="secondary" onClick={onClose}>Close</Button>
            <Button variant="secondary" icon={<Download size={16} aria-hidden />} disabled={!printQueue.length && !visibleItems.length} onClick={downloadSampleSvg}>
              Download SVG
            </Button>
            <Button icon={<Printer size={16} aria-hidden />} disabled={printQueue.length === 0} onClick={() => window.print()}>
              Print {printQueue.length} label{printQueue.length === 1 ? '' : 's'}
            </Button>
          </>
        )}
      >
        <div className="stack">
          <div className="sf-form-grid">
            <Field label="Paper / sticker preset">
              <Select value={presetId} onChange={(e) => setPresetId(e.target.value as LabelPresetId)}>
                {(Object.keys(LABEL_PRESETS) as LabelPresetId[]).map((k) => (
                  <option key={k} value={k}>{LABEL_PRESETS[k].label}</option>
                ))}
              </Select>
            </Field>
            <Field label="Label style">
              <Select value={styleId} onChange={(e) => setStyleId(e.target.value as LabelStyleId)}>
                <option value="classic">Classic Retail (Brand, Title, Bold Price)</option>
                <option value="compact">Compact Hangtag (Tight 38×25mm fit)</option>
                <option value="minimal">Minimalist Boutique (Rule + Clean type)</option>
                <option value="warehouse">Warehouse / Shelf (Big SKU + Extra-tall bars)</option>
              </Select>
            </Field>
            <Field label="Barcode symbology" hint="Numeric codes < 13 digits auto-pad with 0 to EAN-13.">
              <Select value={symbology} onChange={(e) => setSymbology(e.target.value as BarcodeSymbology)}>
                <option value="ean13">EAN-13 (Default, 0-pad &lt; 13 digits)</option>
                <option value="auto">Auto (EAN-13 / UPC-A / EAN-8 / Code-128)</option>
                <option value="code128">Code-128 (Compact alphanumeric)</option>
                <option value="upca">UPC-A (12-digit North America)</option>
                <option value="ean8">EAN-8 (8-digit compact)</option>
              </Select>
            </Field>
            {stores.data && stores.data.length > 0 ? (
              <Field label="Stock store (for Match stock)">
                <Select value={storeId} onChange={(e) => setStoreId(e.target.value)}>
                  {stores.data.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </Select>
              </Field>
            ) : null}
          </div>

          <div className="row" style={{ flexWrap: 'wrap', gap: 14 }}>
            <Checkbox label="Brand / Store" checked={showBrand} onChange={(e) => setShowBrand(e.target.checked)} />
            <Checkbox label="Price" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} />
            <Checkbox label="SKU" checked={showSku} onChange={(e) => setShowSku(e.target.checked)} />
            <Checkbox label="Unit" checked={showUnit} onChange={(e) => setShowUnit(e.target.checked)} />
            <Checkbox label="Cut border" checked={showBorder} onChange={(e) => setShowBorder(e.target.checked)} />
          </div>

          {missingInQueue.length > 0 && canWrite ? (
            <Banner tone="info" title={`${missingInQueue.length} item${missingInQueue.length === 1 ? '' : 's'} have no saved barcode yet`}>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                <span>Preview falls back to encoding SKU until a valid GS1 EAN-13 barcode is assigned.</span>
                <Button size="sm" icon={<Sparkles size={14} aria-hidden />} loading={busyGen} onClick={() => void generateBarcodesFor(missingInQueue)}>
                  Generate {missingInQueue.length} EAN-13 barcode{missingInQueue.length === 1 ? '' : 's'}
                </Button>
              </div>
            </Banner>
          ) : null}

          {shortNumericInQueue.length > 0 && canWrite ? (
            <Banner tone="warn" title={`${shortNumericInQueue.length} barcode${shortNumericInQueue.length === 1 ? '' : 's'} shorter than 13 digits will be zero-padded on EAN-13 stickers`}>
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                <span>Normalize the stored catalog barcodes too so database records and printed stickers match verbatim.</span>
                <Button size="sm" variant="secondary" loading={busyGen} onClick={() => void padShortBarcodes()}>
                  Normalize {shortNumericInQueue.length} to EAN-13
                </Button>
              </div>
            </Banner>
          ) : null}

          {totalRequested > MAX_PRINT_LABELS ? (
            <Banner tone="warn" title={`Print job capped at ${MAX_PRINT_LABELS} labels (${totalRequested} requested)`}>
              Split large print runs into batches of up to {MAX_PRINT_LABELS} stickers to keep browser printing responsive.
            </Banner>
          ) : null}

          <div className="toolbar" style={{ padding: 0 }}>
            <Input
              aria-label="Filter label items"
              placeholder="Filter products, SKU, or barcode…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              style={{ flex: 1 }}
            />
            <Button size="sm" variant="secondary" onClick={() => {
              const next: Record<string, number> = {};
              allItems.forEach((it) => { next[it.variant.id] = 1; });
              setCopies(next);
            }}>1 each</Button>
            <Button size="sm" variant="secondary" disabled={!storeId || inventory.isPending} onClick={applyStockCopies}>Match stock</Button>
            <Button size="sm" variant="ghost" onClick={() => setCopies({})}>Clear</Button>
          </div>

          <div style={{ maxHeight: 210, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 10, padding: 8 }} className="stack">
            {visibleItems.map((item) => {
              const { product, variant } = item;
              const rawCode = variant.barcode || variant.sku;
              let padNote = '';
              try {
                const enc = encodeBarcode(rawCode, symbology);
                if (enc.zeroPadded) padNote = `→ ${enc.value}`;
                else if (enc.fallbackReason) padNote = 'Code-128';
              } catch {
                // Fallback safely
              }
              return (
                <div key={variant.id} className="row" style={{ justifyContent: 'space-between', gap: 8, padding: '4px 6px', borderBottom: '1px solid var(--line)' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 650, fontSize: 13 }}>
                      {product.name}{variant.name !== 'Default' ? ` — ${variant.name}` : ''}
                    </div>
                    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <span className="muted mono" style={{ fontSize: 11 }}>SKU: {variant.sku}</span>
                      {variant.barcode ? (
                        <StatusBadge tone="success">Barcode: {variant.barcode}{padNote ? ` (${padNote})` : ''}</StatusBadge>
                      ) : (
                        <>
                          <StatusBadge tone="warn">No barcode</StatusBadge>
                          {canWrite ? (
                            <Button size="sm" variant="ghost" disabled={busyGen} onClick={() => void generateBarcodesFor([item])}>
                              Generate EAN-13
                            </Button>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                    <span className="muted" style={{ fontSize: 12 }}>Copies</span>
                    <Input
                      type="number"
                      min={0}
                      max={500}
                      aria-label={`Copies for ${product.name} ${variant.name}`}
                      value={String(copies[variant.id] ?? 0)}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(500, Math.floor(Number(e.target.value) || 0)));
                        setCopies((prev) => ({ ...prev, [variant.id]: val }));
                      }}
                      style={{ width: 72 }}
                    />
                  </div>
                </div>
              );
            })}
            {visibleItems.length === 0 ? <p className="muted" style={{ padding: 12 }}>No matching product variants.</p> : null}
          </div>

          <div className="stack" style={{ gap: 6 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 13 }}>Sticker preview ({printQueue.length} queued · showing first {Math.min(12, printQueue.length)})</strong>
              <span className="muted" style={{ fontSize: 12 }}>{preset.widthMm} × {preset.heightMm} mm · {preset.isRoll ? '1 label per roll cut' : `${preset.cols} per row`}</span>
            </div>
            <div
              className="label-preview-grid"
              style={{ gridTemplateColumns: preset.isRoll ? 'repeat(auto-fill, minmax(190px, max-content))' : `repeat(${preset.cols}, max-content)` }}
            >
              {printQueue.slice(0, 12).map((item, idx) => (
                <StickerCard
                  key={`preview-${item.variant.id}-${idx}`}
                  item={item}
                  preset={preset}
                  styleId={styleId}
                  symbology={symbology}
                  orgName={orgName}
                  showBrand={showBrand}
                  showPrice={showPrice}
                  showSku={showSku}
                  showUnit={showUnit}
                  showBorder={showBorder}
                  fmt={fmt}
                />
              ))}
              {printQueue.length === 0 ? <span className="muted">Set copies ≥ 1 on at least one variant to preview &amp; print labels.</span> : null}
            </div>
          </div>
        </div>
      </Dialog>
      {printPortal}
    </>
  );
}
