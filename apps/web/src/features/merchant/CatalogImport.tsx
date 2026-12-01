import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, SlidersHorizontal, Upload, X } from 'lucide-react';
import { Banner, Button, Checkbox, DataGrid, Field, Select, StatusBadge, Textarea } from '@storefront/ui';
import type { ExistingSkuMode, ImportFieldKey, ImportFormat, ImportPreview, ImportWorkflowMode } from '../../api';
import { detectImportFormat, parseCsvCells, suggestColumnMapping } from '../../api/catalog-import';
import { downloadProductExcelTemplate, readExcelSheetsMatrix } from '../../api/excel-template';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { describeError, type FriendlyError } from '../../lib/errors';

const FIELD_GROUPS: Array<{ title: string; fields: Array<{ key: ImportFieldKey; label: string; required?: boolean }> }> = [
  {
    title: 'Core fields',
    fields: [
      { key: 'name', label: 'Product Name', required: true },
      { key: 'sku', label: 'SKU', required: true },
      { key: 'price', label: 'Selling Price', required: true },
      { key: 'variant', label: 'Variant Name' },
      { key: 'group', label: 'Product Group' },
      { key: 'category', label: 'Category' },
      { key: 'brand', label: 'Brand' },
    ],
  },
  {
    title: 'Pricing, tax & stock',
    fields: [
      { key: 'cost', label: 'Unit Cost' },
      { key: 'unit', label: 'Unit (pcs, kg…)' },
      { key: 'taxCode', label: 'Tax Code (HSN/SAC)' },
      { key: 'taxRate', label: 'Tax %' },
      { key: 'taxMode', label: 'Tax Mode' },
      { key: 'initialStock', label: 'Opening Stock' },
      { key: 'lowStockThreshold', label: 'Low Stock Alert' },
      { key: 'trackStock', label: 'Track Stock' },
      { key: 'barcode', label: 'Barcode' },
      { key: 'description', label: 'Description' },
      { key: 'status', label: 'Status' },
    ],
  },
];

const FORMAT_META: Record<ImportFormat, { label: string; tone: 'info' | 'success' | 'neutral' }> = {
  woocommerce: { label: 'WooCommerce CSV detected', tone: 'info' },
  storefront: { label: 'Storefront Excel template detected', tone: 'success' },
  custom: { label: 'Custom spreadsheet', tone: 'neutral' },
};

export function useCatalogImport(opts: { defaultStoreId?: string | null; categories?: string[] }) {
  const { api, me } = useSession();
  const stores = useQuery({ queryKey: ['stores'], queryFn: () => api.listStores(), staleTime: 60_000 });
  const org = me?.organization ?? null;

  const [csv, setCsv] = useState('');
  const [matrix, setMatrix] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [detectedFormat, setDetectedFormat] = useState<ImportFormat | null>(null);
  const [mapping, setMapping] = useState<Record<ImportFieldKey, number> | null>(null);
  const [overrideWooMapping, setOverrideWooMapping] = useState(false);
  const [showMapper, setShowMapper] = useState(false);

  const [importMode, setImportMode] = useState<ImportWorkflowMode>('catalog');
  const [existingSkuMode, setExistingSkuMode] = useState<ExistingSkuMode>('ignore');
  const [autoGenerateMissingBarcodes, setAutoGenerateMissingBarcodes] = useState(false);
  const [padNumericBarcodesToEan13, setPadNumericBarcodesToEan13] = useState(true);
  const [overwriteExistingBarcodes, setOverwriteExistingBarcodes] = useState(true);
  const [storeId, setStoreId] = useState<string>(opts.defaultStoreId ?? '');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    if (!storeId) {
      const fallback = opts.defaultStoreId || stores.data?.[0]?.id || '';
      if (fallback) setStoreId(fallback);
    }
  }, [storeId, opts.defaultStoreId, stores.data]);

  const applyHeaderDetection = (rows: string[][]) => {
    const hdr = (rows[0] ?? []).map((h) => h.trim());
    const fmt = detectImportFormat(hdr);
    const suggested = suggestColumnMapping(hdr);
    setHeaders(hdr);
    setDetectedFormat(fmt);
    setMapping(suggested);
    setOverrideWooMapping(false);
    setShowMapper(fmt === 'custom' && (suggested.name < 0 || suggested.sku < 0 || suggested.price < 0));
  };

  const setCsvText = (text: string) => {
    setCsv(text);
    setMatrix(null);
    setFileName(null);
    setPreview(null);
    setError(null);
    if (!text.trim()) {
      setHeaders([]);
      setDetectedFormat(null);
      setMapping(null);
      setShowMapper(false);
      return;
    }
    try {
      const parsed = parseCsvCells(text);
      if (parsed.length >= 1) applyHeaderDetection(parsed);
    } catch {
      // Wait for explicit preview click to surface detailed CSV quoting error.
    }
  };

  const loadFile = async (file: File) => {
    setError(null);
    setPreview(null);
    if (file.size > 10_000_000) {
      setError(describeError(new Error('Spreadsheets up to 10 MB are supported per upload.')));
      return;
    }
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.xlsx')) {
        const rows = await readExcelSheetsMatrix(file);
        setMatrix(rows);
        setCsv('');
        setFileName(file.name);
        applyHeaderDetection(rows);
      } else {
        const text = await file.text();
        const rows = parseCsvCells(text);
        setMatrix(null);
        setCsv(text);
        setFileName(file.name);
        applyHeaderDetection(rows);
      }
    } catch (e) {
      setError(describeError(e));
    }
  };

  const clearSource = () => {
    setCsv('');
    setMatrix(null);
    setFileName(null);
    setHeaders([]);
    setDetectedFormat(null);
    setMapping(null);
    setOverrideWooMapping(false);
    setShowMapper(false);
    setPreview(null);
    setError(null);
    setProgress(null);
  };

  const downloadTemplate = async () => {
    setDownloading(true);
    setError(null);
    try {
      await downloadProductExcelTemplate({
        currency: org?.currency ?? 'INR',
        categories: opts.categories ?? [],
        defaultTaxRateBps: org?.defaultTaxRateBps ?? 0,
        taxInclusive: !!org?.taxInclusive,
      });
    } catch (e) {
      setError(describeError(e));
    } finally {
      setDownloading(false);
    }
  };

  const hasSource = Boolean(matrix?.length || csv.trim());
  const dataRowCount = useMemo(() => {
    if (matrix) return Math.max(0, matrix.length - 1);
    if (!csv.trim()) return 0;
    try { return Math.max(0, parseCsvCells(csv).length - 1); } catch { return 0; }
  }, [matrix, csv]);

  const runPreview = async () => {
    setBusy(true);
    setError(null);
    setProgress(null);
    try {
      const shouldPassMapping = detectedFormat !== 'woocommerce' || overrideWooMapping;
      const result = await api.previewImport({
        ...(matrix ? { matrix } : { csvText: csv }),
        mode: importMode,
        storeId: storeId || undefined,
        existingSkuMode,
        autoGenerateMissingBarcodes,
        padNumericBarcodesToEan13,
        overwriteExistingBarcodes,
        ...(shouldPassMapping && mapping ? { mapping, forceStandard: overrideWooMapping } : {}),
        fileName: fileName ?? undefined,
      });
      setPreview(result);
      return result;
    } catch (e) {
      setError(describeError(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const runCommit = async () => {
    if (!preview) return null;
    setBusy(true);
    setError(null);
    setProgress({ done: 0, total: 1 });
    try {
      const result = await api.commitImport(preview.importId, {
        onProgress: (done, total) => setProgress({ done, total }),
      });
      return result;
    } catch (e) {
      setError(describeError(e));
      return null;
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return {
    stores: stores.data ?? [],
    csv,
    matrix,
    fileName,
    headers,
    detectedFormat,
    mapping,
    overrideWooMapping,
    showMapper,
    importMode,
    existingSkuMode,
    autoGenerateMissingBarcodes,
    padNumericBarcodesToEan13,
    overwriteExistingBarcodes,
    storeId,
    preview,
    error,
    busy,
    downloading,
    progress,
    hasSource,
    dataRowCount,
    setCsvText,
    loadFile,
    clearSource,
    downloadTemplate,
    setShowMapper,
    setOverrideWooMapping: (val: boolean) => { setOverrideWooMapping(val); setPreview(null); },
    setImportMode: (m: ImportWorkflowMode) => { setImportMode(m); setPreview(null); },
    setAutoGenerateMissingBarcodes: (v: boolean) => { setAutoGenerateMissingBarcodes(v); setPreview(null); },
    setPadNumericBarcodesToEan13: (v: boolean) => { setPadNumericBarcodesToEan13(v); setPreview(null); },
    setOverwriteExistingBarcodes: (v: boolean) => { setOverwriteExistingBarcodes(v); setPreview(null); },
    updateMappingField: (key: ImportFieldKey, colIndex: number) => {
      setMapping((prev) => (prev ? { ...prev, [key]: colIndex } : prev));
      setPreview(null);
    },
    setExistingSkuMode: (mode: ExistingSkuMode) => { setExistingSkuMode(mode); setPreview(null); },
    setStoreId: (id: string) => { setStoreId(id); setPreview(null); },
    runPreview,
    runCommit,
  };
}

export function CatalogImportBody({
  state,
  sampleCsv,
  compact = false,
}: {
  state: ReturnType<typeof useCatalogImport>;
  sampleCsv?: string;
  compact?: boolean;
}) {
  const { fmt } = useMoney();
  const fileRef = useRef<HTMLInputElement>(null);
  const meta = state.detectedFormat ? FORMAT_META[state.detectedFormat] : null;
  const previewRows = state.preview?.rows ?? [];
  const truncatedPreview = previewRows.length > 100;

  return (
    <div className="stack">
      {state.error ? <Banner tone="danger" title={state.error.title}>{state.error.message}</Banner> : null}

      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="sf-sr-only"
        aria-label="Choose Excel or CSV file"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) await state.loadFile(f);
          e.target.value = '';
        }}
      />

      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <Button
          variant="secondary"
          icon={<Download size={16} aria-hidden />}
          loading={state.downloading}
          disabled={state.busy}
          onClick={() => void state.downloadTemplate()}
        >
          Download Excel template (.xlsx)
        </Button>
        <Button
          variant="secondary"
          icon={<Upload size={16} aria-hidden />}
          disabled={state.busy}
          onClick={() => fileRef.current?.click()}
        >
          Upload Excel / CSV
        </Button>
        {sampleCsv ? (
          <Button variant="secondary" disabled={state.busy} onClick={() => state.setCsvText(sampleCsv)}>
            Use example
          </Button>
        ) : null}
        {meta ? <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge> : null}
        {state.headers.length > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            icon={<SlidersHorizontal size={14} aria-hidden />}
            onClick={() => state.setShowMapper((v) => !v)}
          >
            {state.showMapper ? 'Hide column map' : 'Map columns'}
          </Button>
        ) : null}
      </div>

      {state.fileName && state.matrix ? (
        <div className="sf-panel row" style={{ padding: '10px 14px', justifyContent: 'space-between', alignItems: 'center' }}>
          <div className="row" style={{ gap: 10 }}>
            <FileSpreadsheet size={18} aria-hidden />
            <div>
              <strong>{state.fileName}</strong>
              <span className="muted" style={{ marginLeft: 8 }}>{state.dataRowCount} row{state.dataRowCount === 1 ? '' : 's'}</span>
            </div>
          </div>
          <Button variant="ghost" size="sm" icon={<X size={14} aria-hidden />} disabled={state.busy} onClick={state.clearSource}>
            Remove file
          </Button>
        </div>
      ) : (
        <Field label="CSV data" hint="Upload a Storefront .xlsx template, a WooCommerce Product CSV export, or paste CSV rows below.">
          <Textarea
            value={state.csv}
            disabled={state.busy}
            onChange={(e) => state.setCsvText(e.target.value)}
            placeholder={sampleCsv}
            style={{ minHeight: compact ? 110 : 120, fontFamily: 'ui-monospace, monospace' }}
          />
        </Field>
      )}

      {state.showMapper && state.mapping && state.headers.length > 0 ? (
        <fieldset className="sf-panel stack" style={{ padding: 14, margin: 0, gap: 12 }}>
          <legend className="sf-label" style={{ padding: '0 6px' }}>Column mapping</legend>
          {state.detectedFormat === 'woocommerce' && !state.overrideWooMapping ? (
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <span className="muted">WooCommerce variable products, attributes, sale prices, and HTML descriptions are mapped automatically.</span>
              <Button size="sm" variant="secondary" onClick={() => state.setOverrideWooMapping(true)}>Override columns manually</Button>
            </div>
          ) : (
            FIELD_GROUPS.map((grp) => (
              <div key={grp.title} className="stack" style={{ gap: 6 }}>
                <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{grp.title}</span>
                <div className="sf-form-grid">
                  {grp.fields.map((f) => (
                    <Field key={f.key} label={f.label} required={f.required}>
                      <Select
                        value={String(state.mapping?.[f.key] ?? -1)}
                        disabled={state.busy}
                        onChange={(e) => state.updateMappingField(f.key, Number(e.target.value))}
                      >
                        <option value="-1">(Not mapped)</option>
                        {state.headers.map((h, idx) => (
                          <option key={`${idx}-${h}`} value={String(idx)}>{h || `Column ${idx + 1}`}</option>
                        ))}
                      </Select>
                    </Field>
                  ))}
                </div>
              </div>
            ))
          )}
        </fieldset>
      ) : null}

      <div className="sf-form-grid">
        {!compact ? (
          <Field label="Import workflow">
            <Select
              aria-label="Import workflow"
              value={state.importMode}
              disabled={state.busy}
              onChange={(e) => state.setImportMode(e.target.value as ImportWorkflowMode)}
            >
              <option value="catalog">Full Product Catalog (create/update products &amp; stock)</option>
              <option value="barcode_association">Associate Barcodes Only (match SKU → assign barcode)</option>
            </Select>
          </Field>
        ) : null}
        {state.importMode === 'catalog' ? (
          <Field label="When a SKU already exists">
            <Select
              aria-label="When a SKU already exists"
              value={state.existingSkuMode}
              disabled={state.busy}
              onChange={(e) => state.setExistingSkuMode(e.target.value as ExistingSkuMode)}
            >
              <option value="ignore">Ignore matching SKUs (skip duplicates, import new items)</option>
              <option value="update">Update matching SKUs &amp; increment stock</option>
            </Select>
          </Field>
        ) : null}
        {state.importMode === 'catalog' && state.stores.length > 0 ? (
          <Field label="Store for opening / restock qty">
            <Select
              aria-label="Store for opening or restock quantity"
              value={state.storeId}
              disabled={state.busy}
              onChange={(e) => state.setStoreId(e.target.value)}
            >
              <option value="">Select store…</option>
              {state.stores.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          </Field>
        ) : null}
      </div>

      <div className="row" style={{ flexWrap: 'wrap', gap: 14 }}>
        <Checkbox
          label="Zero-pad numeric barcodes < 13 digits to EAN-13"
          checked={state.padNumericBarcodesToEan13}
          disabled={state.busy}
          onChange={(e) => state.setPadNumericBarcodesToEan13(e.target.checked)}
        />
        <Checkbox
          label="Auto-generate GS1 EAN-13 for blank barcodes"
          checked={state.autoGenerateMissingBarcodes}
          disabled={state.busy}
          onChange={(e) => state.setAutoGenerateMissingBarcodes(e.target.checked)}
        />
        {state.importMode === 'barcode_association' ? (
          <Checkbox
            label="Overwrite existing barcodes on matched SKUs"
            checked={state.overwriteExistingBarcodes}
            disabled={state.busy}
            onChange={(e) => state.setOverwriteExistingBarcodes(e.target.checked)}
          />
        ) : null}
      </div>

      {state.progress ? (
        <Banner tone="info" title={`Importing batch ${state.progress.done} of ${state.progress.total}…`}>
          Please keep this window open while products and opening stock are saved.
        </Banner>
      ) : null}

      {state.preview ? (
        <div className="stack" style={{ gap: 8 }}>
          <Banner
            tone={state.preview.errorCount || state.preview.needsStore ? 'warn' : 'success'}
            title={`${state.preview.validCount} ready, ${state.preview.errorCount} with problems.`}
          >
            {state.preview.needsStore
              ? 'Select a store above before importing items with opening or restock quantities.'
              : [
                  (state.preview.warningCount ?? 0) > 0 ? `${state.preview.warningCount} warning${state.preview.warningCount === 1 ? '' : 's'}` : null,
                  (state.preview.skippedCount ?? 0) > 0 ? `${state.preview.skippedCount} existing SKU${state.preview.skippedCount === 1 ? '' : 's'} ignored` : null,
                  state.preview.existingSkuMode === 'update' ? 'Matching SKUs will update details and increment stock.' : 'Rows with problems will be blocked until corrected.',
                ].filter(Boolean).join(' · ')}
          </Banner>
          <DataGrid
            caption="Import preview"
            rows={previewRows.slice(0, 100)}
            rowKey={(r) => `${r.row}-${r.sku ?? r.name}`}
            footer={truncatedPreview ? <span>Showing first 100 of {previewRows.length} rows.</span> : undefined}
            columns={[
              { key: 'r', header: 'Row', render: (r) => r.row },
              {
                key: 'n',
                header: 'Product',
                render: (r) => (
                  <div>
                    <span className="cell-strong">{r.name || '—'}</span>
                    {r.variantName && r.variantName !== 'Default' ? <span className="cell-sub">{r.variantName}</span> : null}
                  </div>
                ),
              },
              { key: 's', header: 'SKU', render: (r) => r.sku || '—' },
              {
                key: 'b',
                header: 'Barcode',
                render: (r) => r.barcode ? (
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <span className="mono" style={{ fontSize: 12 }}>{r.barcode}</span>
                    {r.barcodeGenerated ? <StatusBadge tone="info">New EAN-13</StatusBadge> : null}
                  </div>
                ) : <span className="muted">—</span>,
              },
              ...(state.preview?.mode !== 'barcode_association'
                ? [
                    { key: 'c', header: 'Category', render: (r: ImportPreview['rows'][number]) => r.category || <span className="muted">—</span> },
                    { key: 'p', header: 'Price', align: 'right' as const, render: (r: ImportPreview['rows'][number]) => (r.priceMinor !== undefined ? fmt(r.priceMinor) : '—') },
                    { key: 'q', header: 'Stock', align: 'right' as const, render: (r: ImportPreview['rows'][number]) => (r.initialStock !== undefined ? r.initialStock : '—') },
                  ]
                : []),
              {
                key: 'st',
                header: 'Result',
                render: (r) => {
                  if (r.status === 'error') return <span className="sf-error-text">{r.messages.join(', ')}</span>;
                  if (r.status === 'skipped') return <StatusBadge tone="neutral">{r.messages[0] ?? 'Ignored'}</StatusBadge>;
                  if (r.status === 'warning') return <StatusBadge tone="warn">{r.messages.join(', ')}</StatusBadge>;
                  return <StatusBadge tone="success">Ready</StatusBadge>;
                },
              },
            ]}
          />
        </div>
      ) : null}
    </div>
  );
}
