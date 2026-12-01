import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, SlidersHorizontal, Upload, X } from 'lucide-react';
import { Banner, Button, DataGrid, Field, Input, Select, StatusBadge, Textarea } from '@storefront/ui';
import type { ExistingSkuMode, ImportStockMode, ImportFieldKey, ImportFormat, ImportPreview } from '../../api';
import { detectImportFormat, parseCsvCells, suggestColumnMapping } from '../../api/catalog-import';
import { downloadProductExcelTemplate, readExcelSheetsMatrix } from '../../api/excel-template';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { describeError, type FriendlyError } from '../../lib/errors';
import { StorefrontApiError } from '../../lib/api';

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

const friendlyImportFailure=(error:unknown,activity:string):FriendlyError=>
  describeError(error instanceof StorefrontApiError?error:new StorefrontApiError(
    'IMPORT_INVALID_FILE',activity+': '+(error instanceof Error?error.message.slice(0,220):'Unknown file format'),422));

const FORMAT_META: Record<ImportFormat, { label: string; tone: 'info' | 'success' | 'neutral' }> = {
  woocommerce: { label: 'WooCommerce CSV detected', tone: 'info' },
  storefront: { label: 'Storefront Excel template detected', tone: 'success' },
  custom: { label: 'Custom spreadsheet', tone: 'neutral' },
};

export function useCatalogImport(opts: { defaultStoreId?: string | null; categories?: string[] }) {
  const { api, me, mode } = useSession();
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

  const [existingSkuMode, setExistingSkuMode] = useState<ExistingSkuMode>('ignore');
  const [stockMode,setStockMode]=useState<ImportStockMode>('preserve');
  const [confirmStockChange,setConfirmStockChange]=useState(false);
  const [deliveryMode,setDeliveryMode]=useState<'recover'|'new'>('recover');
  const [deliveryReference,setDeliveryReference]=useState('');
  const [confirmNewDelivery,setConfirmNewDelivery]=useState(false);
  const recentJobs=useQuery({queryKey:['catalog-import-jobs',org?.id],
    queryFn:()=>api.listImportJobs(),enabled:Boolean(org?.id),staleTime:30000});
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
    if(text.length>10_000_000){
      setError(friendlyImportFailure(new Error('CSV exceeds 10 MB, split it into smaller files.'),'Invalid CSV'));
      return;
    }
    setCsv(text);
    setMatrix(null);
    setFileName(null);
    setPreview(null);
    setConfirmStockChange(false);
    setConfirmNewDelivery(false);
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
    setConfirmStockChange(false);
    setConfirmNewDelivery(false);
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
      } else if(lower.endsWith('.csv')){
        const text = await file.text();
        const rows = parseCsvCells(text);
        setMatrix(null);
        setCsv(text);
        setFileName(file.name);
        applyHeaderDetection(rows);
      } else {
        throw new Error('Only .csv or modern .xlsx files are supported.');
      }
    } catch (e) {
      setError(friendlyImportFailure(e,'Unable to read file'));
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
    setStockMode('preserve');
    setConfirmStockChange(false);
    setDeliveryMode('recover');
    setDeliveryReference('');
    setConfirmNewDelivery(false);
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
        storeId: storeId || undefined,
        existingSkuMode,
        stockMode,
        ...(shouldPassMapping && mapping ? { mapping, forceStandard: overrideWooMapping } : {}),
        fileName: fileName ?? undefined,
      });
      setPreview(result);
      return result;
    } catch (e) {
      setError(friendlyImportFailure(e,'Cannot preview import'));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const runCommit = async () => {
    if (!preview) return null;
    if(stockMode!=='preserve'&&!confirmStockChange){
      setError(describeError(new StorefrontApiError('IMPORT_CONFIRMATION_REQUIRED','Review stock quantities and acknowledge the selected reconciliation mode before committing.',422)));
      return null;
    }
    if(deliveryMode==='new' && (stockMode!=='add'||existingSkuMode!=='update'||
        deliveryReference.trim().length<4||!confirmNewDelivery)){
      setError(describeError(new StorefrontApiError('DELIVERY_CONFIRMATION_REQUIRED',
        'For a new physical delivery, select Add stock, enter a supplier delivery reference (4–80 characters), and confirm it is a separate receipt.',422)));
      return null;
    }
    setBusy(true);
    setError(null);
    setProgress({ done: 0, total: 1 });
    try {
      const result = await api.commitImport(preview.importId, {
        onProgress: (done, total) => setProgress({ done, total }),
        ...(deliveryMode==='new'?{newDeliveryReference:deliveryReference.trim()}:{}),
      });
      void recentJobs.refetch();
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
    existingSkuMode,
    storeId,
    preview,
    error,
    busy,
    downloading,
    progress,
    recentJobs:recentJobs.data??[],
    isLive:mode==='live',
    stockMode,
    confirmStockChange,
    deliveryMode,
    deliveryReference,
    confirmNewDelivery,
    readyToCommit:Boolean(preview&&preview.validCount>0&&preview.errorCount===0&&!preview.needsStore&&
      (stockMode==='preserve'||confirmStockChange)&&
      (deliveryMode==='recover'||(stockMode==='add'&&existingSkuMode==='update'&&
        deliveryReference.trim().length>=4&&confirmNewDelivery))),
    hasSource,
    dataRowCount,
    setCsvText,
    loadFile,
    clearSource,
    downloadTemplate,
    setShowMapper,
    setOverrideWooMapping: (val: boolean) => { setOverrideWooMapping(val); setPreview(null);setConfirmNewDelivery(false); },
    updateMappingField: (key: ImportFieldKey, colIndex: number) => {
      setMapping((prev) => (prev ? { ...prev, [key]: colIndex } : prev));
      setPreview(null);
      setConfirmNewDelivery(false);
    },
    setExistingSkuMode: (mode: ExistingSkuMode) => {
      setExistingSkuMode(mode); setPreview(null); setConfirmStockChange(false);
      if(mode==='ignore'){setStockMode('preserve');setDeliveryMode('recover');setConfirmNewDelivery(false);}
    },
    setStockMode:(mode:ImportStockMode)=>{setStockMode(mode);setPreview(null);setConfirmStockChange(false);if(mode!=='add'){setDeliveryMode('recover');setConfirmNewDelivery(false);}},
    setDeliveryMode:(mode:'recover'|'new')=>{setDeliveryMode(mode);setConfirmNewDelivery(false);},
    setDeliveryReference:(reference:string)=>{setDeliveryReference(reference);setConfirmNewDelivery(false);},
    setConfirmNewDelivery,
    setConfirmStockChange,
    setStoreId: (id: string) => { setStoreId(id); setPreview(null); setConfirmStockChange(false);setConfirmNewDelivery(false); },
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
        <Field label="When a SKU already exists">
          <Select
            aria-label="When a SKU already exists"
            value={state.existingSkuMode}
            disabled={state.busy}
            onChange={(e) => state.setExistingSkuMode(e.target.value as ExistingSkuMode)}
          >
            <option value="ignore">Ignore matching SKUs (skip duplicates, import new items)</option>
            <option value="update">Update matching SKUs (choose stock behavior below)</option>
          </Select>
        </Field>
        {state.existingSkuMode==='update' ? (
          <Field label="Existing SKU stock behavior">
            <Select aria-label="Existing SKU stock behavior" disabled={state.busy}
              value={state.stockMode}
              onChange={(e)=>state.setStockMode(e.target.value as ImportStockMode)}>
              <option value="preserve">Preserve existing stock (recommended)</option>
              <option value="set">Set current stock to file quantity (absolute WooCommerce)</option>
              <option value="add">Add file quantity as a stock receipt (incremental)</option>
            </Select>
          </Field>
        ):null}
        {state.stores.length > 0 ? (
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

      {state.isLive&&state.existingSkuMode==='update'&&state.stockMode==='add'?(
        <div className="sf-panel stack" style={{padding:'12px 14px'}}>
          <strong>Physical delivery intent</strong>
          <Field label="How should this upload be handled?">
            <Select aria-label="Physical delivery intent" disabled={state.busy}
              value={state.deliveryMode}
              onChange={(e)=>state.setDeliveryMode(e.target.value as 'recover'|'new')}>
              <option value="recover">Resume or verify the same previous import (no second receipt)</option>
              <option value="new">New physical delivery — record a separate stock receipt</option>
            </Select>
          </Field>
          {state.deliveryMode==='new'?(
            <>
              <Field label="Supplier invoice / delivery reference" required>
                <Input aria-label="Supplier delivery reference" maxLength={80}
                  placeholder="e.g. INV-2026-001" disabled={state.busy}
                  value={state.deliveryReference}
                  onChange={(e)=>state.setDeliveryReference(e.target.value)}/>
              </Field>
              <p className="muted">Use the <strong>same reference</strong> after an interrupted upload to resume safely. A different physical shipment needs a different reference. An original matching import must already be completed.</p>
              <label className="row" style={{gap:10,alignItems:'flex-start'}}>
                <input type="checkbox" disabled={state.busy}
                  checked={state.confirmNewDelivery}
                  onChange={(e)=>state.setConfirmNewDelivery(e.target.checked)}/>
                <span>I confirm this is a <strong>separate verified physical delivery</strong>, not a retry of stock already received. I have checked its invoice, quantities and valuation.</span>
              </label>
            </>
          ):null}
        </div>
      ):null}

      <p className="muted">
        Imports are backed by an audited, resumable server job. If a connection
        fails, upload the <strong>same file with the same settings</strong> to
        recover completed batches without duplicating stock. Never select
        incremental receipts for a WooCommerce current-stock snapshot.
      </p>
      {state.recentJobs.length>0 ? (
        <div className="sf-panel" style={{padding:'10px 14px'}}>
          <strong>Recent import jobs</strong>
          <ul className="stack" style={{gap:4,marginTop:8}}>
            {state.recentJobs.slice(0,5).map((job)=>(
              <li key={job.id}>
                {job.deliveryReference ? `Delivery ${job.deliveryReference} · ` : ''}{job.appliedBatches}/{job.totalBatches} batches · {job.completedAt?'Completed':'Resumable'} ·
                {' '}{new Date(job.createdAt*1000).toLocaleString()}
              </li>
            ))}
          </ul>
        </div>
      ):null}
      {state.progress ? (
        <Banner tone="info" title={`Importing batch ${state.progress.done} of ${state.progress.total}…`}>
          Please keep this window open while products and opening stock are saved.
        </Banner>
      ) : null}

      {state.preview ? (
        <div className="stack" style={{ gap: 8 }}>
          {(state.preview.stockChanges?.length??0)>0? (
            <Banner tone="warn" title={state.stockMode==='preserve'?'New product opening stock':'Stock movement review'}>
              {state.preview.stockChanges?.length} variants will change stock. Additions:
              {' '}{state.preview.stockChanges?.filter(v=>v.delta>0).reduce((n,v)=>n+v.delta,0)??0};
              removals: {state.preview.stockChanges?.filter(v=>v.delta<0).reduce((n,v)=>n-v.delta,0)??0}.
              {state.stockMode==='set'?' Target quantities will be reconciled to the file, not added to the balance.':''}
            </Banner>
          ):null}
          {state.stockMode!=='preserve'?(
            <label className="row" style={{gap:10,alignItems:'flex-start'}}>
              <input type="checkbox" checked={state.confirmStockChange}
                onChange={(e)=>state.setConfirmStockChange(e.target.checked)}/>
              <span>I have verified the target store and stock quantities. I understand
                this can change inventory valuation and that committed batches
                cannot be reversed by closing this dialog.</span>
            </label>
          ):null}
          <Banner
            tone={state.preview.errorCount || state.preview.needsStore ? 'warn' : 'success'}
            title={`${state.preview.validCount} ready, ${state.preview.errorCount} with problems.`}
          >
            {state.preview.needsStore
              ? 'Select a store above before importing items with opening or restock quantities.'
              : [
                  (state.preview.warningCount ?? 0) > 0 ? `${state.preview.warningCount} warning${state.preview.warningCount === 1 ? '' : 's'}` : null,
                  (state.preview.skippedCount ?? 0) > 0 ? `${state.preview.skippedCount} existing SKU${state.preview.skippedCount === 1 ? '' : 's'} ignored` : null,
                  state.preview.existingSkuMode === 'update' ? (state.stockMode === 'preserve' ? 'Matching SKUs will preserve current inventory.' : state.stockMode === 'set' ? 'Matching SKUs will reconcile stock to absolute file quantities.' : 'Matching SKUs will receive an additive stock movement.') : 'Rows with problems will be blocked until corrected.',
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
              { key: 'c', header: 'Category', render: (r) => r.category || <span className="muted">—</span> },
              { key: 'p', header: 'Price', align: 'right', render: (r) => (r.priceMinor !== undefined ? fmt(r.priceMinor) : '—') },
              { key: 'q', header: 'Stock', align: 'right', render: (r) => (r.initialStock !== undefined ? r.initialStock : '—') },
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
