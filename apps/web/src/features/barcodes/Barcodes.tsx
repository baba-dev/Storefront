import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { Banner, Button, EmptyState, LoadingBlock, SearchInput, useToast } from '@storefront/ui';
import { CodeChip } from '../../components/scan/CodeChip';
import { PageHead } from '../../components/PageHead';
import { describeError } from '../../lib/errors';
import { classifyCode } from '../../lib/scan/classify';
import { generateStoreCode } from '../../lib/scan/store-code';
import { useConnectivity } from '../../state/connectivity';
import { useSession } from '../../state/session';
import { variantIdsForSelection } from '../labels/labels-model';
import { BulkDialog } from './BulkDialog';
import type { BulkProgress } from './bulk';
import { CoverageStrip } from './CoverageStrip';
import { ShelfTagArt } from './ShelfTagArt';
import { RegisterPanel } from './RegisterPanel';
import { bulkTargets, classifyCoverage, type CoverageClass, type CoverageRow } from './coverage';
import { weightedPluSet } from './link';

const PAGE = 50;
const LABELS: Record<CoverageClass, string> = {
  ok: 'have a code', missing: 'have no code', 'alias-only': 'have only an alternate code', legacy: 'use a legacy code', problem: 'need a look', duplicate: 'share a code',
};
const ORDER: CoverageClass[] = ['ok', 'alias-only', 'legacy', 'problem', 'duplicate', 'missing'];
const nameFor = (r: CoverageRow) => `${r.product.name}${r.variant.name !== 'Default' ? ` — ${r.variant.name}` : ''}`;

export function Barcodes() {
  const { api, can } = useSession();
  const online = useConnectivity((s) => s.browserOnline && s.serviceReachable);
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const products = useQuery({ queryKey: ['products', 'all'], queryFn: () => api.listAllProducts() });
  const canWrite = can('catalog:write');
  const [filter, setFilter] = useState<CoverageClass | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [progress, setProgress] = useState<BulkProgress | null>(null);
  const [unsupported, setUnsupported] = useState(false);

  const coverage = useMemo(() => classifyCoverage(products.data ?? []), [products.data]);
  const plus = useMemo(() => weightedPluSet(products.data ?? []), [products.data]);
  const targets = useMemo(() => bulkTargets(coverage.rows), [coverage.rows]);
  const names = useMemo(() => new Map(coverage.rows.map((r) => [r.variant.id, nameFor(r)])), [coverage.rows]);
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['products'] }), qc.invalidateQueries({ queryKey: ['catalog'] })]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return coverage.rows.filter((r) => (!filter || r.cls === filter) && (!q || [r.product.name, r.variant.name, r.variant.sku, r.code ?? '', ...(r.variant.barcodeAliases ?? [])].some((s) => s.toLowerCase().includes(q))));
  }, [coverage.rows, filter, query]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const current = Math.min(page, pages - 1);
  const shown = visible.slice(current * PAGE, (current + 1) * PAGE);

  const withCode = coverage.total - coverage.counts.missing;
  const segments = ORDER.map((id) => ({ id, label: LABELS[id], count: coverage.counts[id] }));

  const act = async (id: string, fn: () => Promise<void>) => {
    setBusy(id);
    try { await fn(); await refresh(); } catch (e) { toast.show(describeError(e).message, 'danger'); } finally { setBusy(null); }
  };
  const generate = (r: CoverageRow) => act(r.variant.id, async () => { await api.generateVariantBarcode(r.variant.id); toast.show('Store code saved.'); });
  const upgrade = (r: CoverageRow) => act(r.variant.id, async () => {
    const old = r.code!; const next = generateStoreCode();
    await api.addVariantBarcodeAlias(r.variant.id, old, 'auto'); // old code first, so a failure leaves both scanning to this variant
    await api.updateVariant(r.variant.id, { barcode: next });
    toast.show(`Upgraded. ${old} still scans as an alternate code.`);
  });
  const print = (ids: string[]) => {
    const { ids: sent, truncated } = variantIdsForSelection([{ id: 'x', variants: ids.map((id) => ({ id })) }] as never, new Set(['x']), 200);
    if (truncated) toast.show('Only the first 200 variants were sent to the labels page. Print the rest in a second batch.');
    navigate('/labels', { state: { variantIds: sent } });
  };

  const bulkReason = !canWrite ? 'Your role can view barcodes but not change them.'
    : !online ? 'Reconnect to generate codes.'
    : unsupported ? 'Bulk generation needs a server update. You can still generate codes one at a time.'
    : targets.length === 0 ? 'Every variant already has a code.' : null;

  if (products.isLoading) return <div className="page"><PageHead title="Barcodes" /><LoadingBlock label="Loading products" /></div>;
  if (coverage.total === 0) return (
    <div className="page"><PageHead title="Barcodes" subtitle="Give every product on the shelf a code that the register can scan." />
      <div className="sf-bc-empty"><ShelfTagArt /><EmptyState title="Add products first">Barcodes belong to product variants. Add a product, then come back to generate or register its code.</EmptyState></div></div>
  );

  return (
    <div className="page sf-bc">
      <PageHead title="Barcodes" subtitle="Give every product on the shelf a code that the register can scan." actions={canWrite ? (
        <Button disabled={bulkReason !== null} onClick={() => setBulkOpen(true)}>{`Generate store codes for ${targets.length} ${targets.length === 1 ? 'variant' : 'variants'}`}</Button>
      ) : undefined} />
      <p className="sf-bc-headline">{withCode} of {coverage.total} variants have a barcode.</p>
      <CoverageStrip segments={segments} total={coverage.total} scan={progress} active={filter} onSelect={(id) => { setFilter((f) => (f === id ? null : id)); setPage(0); }} />
      {bulkReason ? <p role="status" className="muted">{bulkReason}</p> : null}

      <RegisterPanel nameOf={(id) => names.get(id) ?? 'a product'} onLinked={() => void refresh()} />

      <section className="stack" aria-label="Variants">
        <SearchInput aria-label="Find item, SKU or barcode" placeholder="Find item, SKU or barcode" icon={<Search size={18} aria-hidden />} value={query} onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
        {shown.length === 0 ? <EmptyState title="Nothing to show">No variants match this filter.</EmptyState> : (
          <ul className="sf-bc-list" aria-label="Variants">
            {shown.map((r) => (
              <li key={r.variant.id} className="sf-bc-row">
                <div className="sf-bc-name">
                  <strong>{nameFor(r)}</strong>
                  <span className="muted">{r.variant.sku}</span>
                </div>
                <div className="sf-bc-code">
                  {r.code ? <><span className="mono">{r.code}</span> <CodeChip info={classifyCode(r.code, { weightedPlus: plus })} /></> : r.cls === 'alias-only' ? <span className="muted">Alternate codes only</span> : <span className="muted">No barcode</span>}
                  {r.note && r.cls === 'duplicate' ? <small>{r.note}</small> : null}
                </div>
                <div className="sf-bc-actions">
                  {canWrite && r.cls === 'missing' ? <Button variant="secondary" loading={busy === r.variant.id} disabled={!online || !!busy} aria-label={`Generate store code for ${nameFor(r)}`} onClick={() => void generate(r)}>Generate</Button> : null}
                  {canWrite && r.cls === 'legacy' ? <Button variant="secondary" loading={busy === r.variant.id} disabled={!online || !!busy} aria-label={`Upgrade ${nameFor(r)}`} onClick={() => void upgrade(r)}>Upgrade</Button> : null}
                  {r.code ? <Button variant="ghost" aria-label={`Print label for ${nameFor(r)}`} onClick={() => navigate('/labels', { state: { variantIds: [r.variant.id] } })}>Print label</Button> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="row-between">
          <span className="muted">{visible.length} matching variants</span>
          <div className="row"><Button variant="secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</Button><span>{current + 1} / {pages}</span><Button variant="secondary" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Next</Button></div>
        </div>
      </section>
      {!canWrite ? <Banner tone="info" title="View only">Ask a manager to generate or register codes.</Banner> : null}
      {bulkOpen ? <BulkDialog targets={targets} names={names} onClose={() => { setBulkOpen(false); setProgress(null); void refresh(); }} onProgress={setProgress} onFinished={() => void refresh()} onUnsupported={() => setUnsupported(true)} onPrint={(ids) => { setBulkOpen(false); print(ids); }} /> : null}
    </div>
  );
}
