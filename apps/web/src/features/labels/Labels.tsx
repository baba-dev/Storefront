import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Download, Printer, Search } from 'lucide-react';
import type { BarcodeSymbology } from '@storefront/domain';
import { Banner, Button, Checkbox, EmptyState, Field, Input, LoadingBlock, SearchInput, Select, Tabs, useAnnounce, useToast } from '@storefront/ui';
import { buildStandaloneBarcodeSvg } from '../../components/BarcodeSvg';
import { CodeChip } from '../../components/scan/CodeChip';
import { PageHead } from '../../components/PageHead';
import { useMoney } from '../../components/useMoney';
import { describeError } from '../../lib/errors';
import { classifyCode } from '../../lib/scan/classify';
import { weightedPluSet } from '../barcodes/link';
import { useLinkPrompt } from '../../lib/scan/link-store';
import { useScan, useScanHandler } from '../../lib/scan/ScanProvider';
import { useSession } from '../../state/session';
import { Label, PrintPortal } from './LabelSheet';
import { LABEL_LIMIT, PICKER_PAGE_SIZE, PRESETS, buildQueue, isLegacyStoreCode, labelProblem, paginate, type LabelItem, type PresetId } from './labels-model';
import { useLabelHandoff } from './useLabelHandoff';
import { useCatalogResolver } from '../../lib/scan/useCatalogResolver';

type Filter = 'all' | 'none' | 'legacy';
const matches = (item: LabelItem, q: string) => [item.product.name, item.variant.name, item.variant.sku, item.variant.barcode ?? '', ...(item.variant.barcodeAliases ?? [])].some((v) => v.toLowerCase().includes(q));

export function Labels() {
  const { api, can } = useSession();
  const { fmt } = useMoney();
  const qc = useQueryClient();
  const toast = useToast();
  const announce = useAnnounce();
  const navigate = useNavigate();
  const { openCamera, cameraSupported } = useScan();
  const { variantIds, setIds } = useLabelHandoff();
  const products = useQuery({ queryKey: ['products', 'all'], queryFn: () => api.listAllProducts() });

  const [tab, setTab] = useState('print');
  const [copies, setCopies] = useState<Record<string, number>>(() => Object.fromEntries(variantIds.map((id) => [id, 1])));
  const [selectedCodes, setSelectedCodes] = useState<Record<string, string>>({});
  const [presetId, setPresetId] = useState<PresetId>('roll50');
  const [format, setFormat] = useState<BarcodeSymbology>('auto');
  const [price, setPrice] = useState(true);
  const [sku, setSku] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [linked, setLinked] = useState<string[]>([]);
  const preset = PRESETS[presetId];
  const weighted = useMemo(() => weightedPluSet(products.data ?? []), [products.data]);
  const canWrite = can('catalog:write');

  const items = useMemo<LabelItem[]>(() => (products.data ?? []).filter((p) => p.active).flatMap((product) => product.variants.map((variant) => {
    const chosen = selectedCodes[variant.id];
    const code = chosen && (chosen === variant.barcode || (variant.barcodeAliases ?? []).includes(chosen)) ? chosen : variant.barcode ?? variant.barcodeAliases?.[0] ?? null;
    return { product, variant: { ...variant, barcode: code } };
  })), [products.data, selectedCodes]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((it) => (filter === 'none' ? !it.variant.barcode : filter === 'legacy' ? isLegacyStoreCode(it.variant.barcode) : true) && (!q || matches(it, q)));
  }, [items, filter, query]);
  const pages = Math.max(1, Math.ceil(visible.length / PICKER_PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const shown = visible.slice(current * PICKER_PAGE_SIZE, (current + 1) * PICKER_PAGE_SIZE);

  const { chosen, total, overLimit, queue } = buildQueue(items, copies, LABEL_LIMIT);
  const invalid = chosen.filter((it) => labelProblem(it, format, preset.width));
  const printable = total > 0 && !overLimit && invalid.length === 0 && !busy;
  const sheets = printable ? paginate(queue, preset) : [];
  const reason = total === 0 ? 'Choose at least one label to print.' : overLimit ? `Reduce the batch to ${LABEL_LIMIT} labels.` : invalid.length ? `${invalid.length} selected variant${invalid.length === 1 ? ' has' : 's have'} an invalid or missing barcode.` : '';

  const setCopy = useCallback((id: string, n: number) => setCopies((old) => ({ ...old, [id]: Math.min(LABEL_LIMIT, Math.max(0, Math.trunc(n))) })), []);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['products'] }), qc.invalidateQueries({ queryKey: ['catalog'] })]);

  const resolve = useCatalogResolver();
  const say = (m: string) => { toast.show(m, 'danger'); announce(m, true); };
  const onScan = async (code: string) => {
    const r = await resolve(code); // loaded catalog, then the server (scale labels, serials), same as everywhere else
    if (r.kind === 'ambiguous') return say('More than one product has this code. Search by name instead.');
    if (r.kind === 'error') return say('Unable to verify the code. Try again or search by name.');
    if (r.kind === 'found') {
      const { product, variant } = r.item;
      if (!product.active) return say(`${product.name} is inactive. Make it active before printing its label.`);
      if (tab === 'link') { toast.show(`${product.name} already has this code.`); announce(`${product.name} already has this code.`); return; }
      setCopies((old) => ({ ...old, [variant.id]: Math.min(LABEL_LIMIT, (old[variant.id] ?? 0) + 1) }));
      announce(`Added a label for ${product.name}.`);
      return;
    }
    if (r.offline) return say('You are offline and this code is not in the saved catalog.');
    if (!canWrite) return say('This code is not in the catalog. Ask a manager to link it.');
    useLinkPrompt.getState().open({ code, onLinked: (res) => { setLinked((old) => [...old, res.variantId]); void refresh(); } });
  };
  useScanHandler({ onScan: (e) => void onScan(e.code) });

  const generate = async (item: LabelItem) => {
    setBusy(item.variant.id);
    try { await api.generateVariantBarcode(item.variant.id); await refresh(); toast.show('Store code saved. Review it before printing.'); }
    catch (e) { toast.show(describeError(e).message, 'danger'); }
    finally { setBusy(null); }
  };
  const download = () => {
    const first = queue[0];
    if (!first?.variant.barcode) return;
    try {
      const svg = buildStandaloneBarcodeSvg(first.variant.barcode, { symbology: format, title: first.product.name, priceLabel: price ? fmt(first.variant.priceMinor) : undefined, sku: sku ? first.variant.sku : undefined });
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      const a = document.createElement('a'); a.href = url; a.download = 'storefront-barcode.svg'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { toast.show(describeError(e).message, 'danger'); }
  };
  const print = () => { setIds(chosen.map((it) => it.variant.id)); window.print(); };
  const nameOf = (variantId: string) => items.find((it) => it.variant.id === variantId)?.product.name ?? 'a product';

  const printPanel = (
    <div className="sf-labels">
      <section className="stack" aria-label="Choose labels">
        <div className="row">
          <Field label="Show"><Select value={filter} onChange={(e) => { setFilter(e.target.value as Filter); setPage(0); }}>
            <option value="all">All variants</option><option value="none">No barcode</option><option value="legacy">Legacy code</option>
          </Select></Field>
          <SearchInput aria-label="Find item, SKU or barcode" placeholder="Find item, SKU or barcode" icon={<Search size={18} aria-hidden />} value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
          <Button variant="secondary" onClick={() => setCopies((old) => ({ ...old, ...Object.fromEntries(shown.filter((it) => !labelProblem(it, format, preset.width)).map((it) => [it.variant.id, 1])) }))}>One each (page)</Button>
          <Button variant="secondary" onClick={() => setCopies({})}>Clear</Button>
        </div>
        {products.isLoading ? <LoadingBlock label="Loading products" /> : shown.length === 0 ? <EmptyState title="Nothing to show">No variants match this filter.</EmptyState> : (
          <ul className="sf-labels-list">
            {shown.map((item) => {
              const { variant: v, product: p } = item;
              const stored = p.variants.find((x) => x.id === v.id)!;
              const codes = [...new Set([stored.barcode, ...(stored.barcodeAliases ?? [])].filter((x): x is string => !!x))];
              const issue = labelProblem(item, format, preset.width);
              return <li key={v.id} className="sf-labels-row">
                <div className="sf-labels-name">
                  <strong>{p.name}{v.name !== 'Default' ? ` — ${v.name}` : ''}</strong>
                  <div className="muted">{v.sku}</div>
                  {v.barcode ? <><span className="mono">{v.barcode}</span> <CodeChip info={classifyCode(v.barcode, { weightedPlus: weighted })} /></> : <span className="muted">No barcode</span>}
                  {issue && (copies[v.id] ?? 0) > 0 ? <small role="status">{issue}</small> : null}
                  {codes.length > 1 ? <Field label="Barcode to print"><Select value={v.barcode ?? ''} onChange={(e) => setSelectedCodes((old) => ({ ...old, [v.id]: e.target.value }))}>{codes.map((c) => <option key={c} value={c}>{c}</option>)}</Select></Field> : null}
                  {!stored.barcode && canWrite ? <Button variant="secondary" loading={busy === v.id} disabled={!!busy} aria-label={`Generate store code for ${p.name}${v.name !== 'Default' ? ' ' + v.name : ''}`} onClick={() => void generate(item)}>Generate store code</Button> : null}
                </div>
                <Field label="Copies">
                  <Input aria-label={`Copies for ${p.name}${v.name !== 'Default' ? ' ' + v.name : ''}`} type="number" inputMode="numeric" min={0} max={LABEL_LIMIT} value={String(copies[v.id] ?? 0)} onChange={(e) => { const n = Number(e.target.value); setCopy(v.id, Number.isFinite(n) ? n : 0); }} />
                </Field>
              </li>;
            })}
          </ul>
        )}
        <div className="row-between">
          <span className="muted">{visible.length} matching variants</span>
          <div className="row"><Button variant="secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</Button><span>{current + 1} / {pages}</span><Button variant="secondary" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Next</Button></div>
        </div>
      </section>
      <aside className="sf-labels-side stack" aria-label="Print settings and preview">
        <Field label="Label paper"><Select value={presetId} onChange={(e) => setPresetId(e.target.value as PresetId)}>{Object.entries(PRESETS).map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}</Select></Field>
        <Field label="Symbology"><Select value={format} onChange={(e) => setFormat(e.target.value as BarcodeSymbology)}>
          <option value="auto">Auto — preserve exact identifier</option><option value="ean13">EAN-13</option><option value="upca">UPC-A</option><option value="ean8">EAN-8</option><option value="code128">Code 128</option>
        </Select></Field>
        <div className="row"><Checkbox label="Show price" checked={price} onChange={(e) => setPrice(e.target.checked)} /><Checkbox label="Show SKU" checked={sku} onChange={(e) => setSku(e.target.checked)} /></div>
        <Banner tone="info" title="Print at actual size (100%)">Store codes are shop-local identifiers, not manufacturer GTINs. Scan a sample with your scanner before printing a batch. Refresh other registers after changing barcode associations.</Banner>
        {reason && total > 0 ? <Banner tone="warn" title="Print job needs review">{reason}</Banner> : null}
        <div className="sf-l2-preview" role="group" aria-label="Label preview">{queue.slice(0, 4).map((item, i) => <Label key={i} item={item} preset={preset} format={format} price={price} sku={sku} fmt={fmt} />)}</div>
        <div className="row">
          <Button icon={<Printer size={16} />} disabled={!printable} onClick={print}>{total > 0 ? `Print ${total} label${total === 1 ? '' : 's'}` : 'Print labels'}</Button>
          <Button variant="secondary" icon={<Download size={16} />} disabled={!printable} onClick={download}>Download first SVG</Button>
        </div>
        {total === 0 ? <p className="muted" role="status">{reason}</p> : null}
      </aside>
      {printable ? <PrintPortal pages={sheets} preset={preset} format={format} price={price} sku={sku} fmt={fmt} /> : null}
    </div>
  );

  const linkPanel = (
    <div className="stack sf-labels-link">
      <Banner tone="info" title="Link mode">Scan a product that is not in your catalog, choose the product it belongs to, then scan the next one. Codes already in the catalog are skipped.</Banner>
      {!canWrite ? <Banner tone="warn" title="Managers only">Linking changes the catalog. Ask a manager to do this walk.</Banner> : null}
      <div className="row">
        {cameraSupported ? <Button icon={<Camera size={16} />} disabled={!canWrite} onClick={() => openCamera('continuous')}>Scan with camera</Button> : null}
        <Button variant="secondary" onClick={() => navigate('/products')}>Create a product</Button>
      </div>
      <p aria-live="polite"><strong>{linked.length} linked this session</strong></p>
      {linked.length ? <ul>{linked.map((id, i) => <li key={id + i}>{nameOf(id)}</li>)}</ul> : <p className="muted">Nothing linked yet. Point a scanner at a product.</p>}
    </div>
  );

  return <div className="stack">
    <PageHead eyebrow="Manage" title="Print labels" subtitle="Print shelf and sticker labels, create store codes, and link manufacturer barcodes." />
    <Tabs label="Labels workspace" value={tab} onChange={setTab} items={[{ id: 'print', label: 'Print queue', panel: printPanel }, { id: 'link', label: 'Link mode', panel: linkPanel }]} />
  </div>;
}
