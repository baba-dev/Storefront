import { variantIdsForSelection } from '../labels/labels-model';
import { nestedDialogOpen } from '../register/interaction';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, ImagePlus, Plus, Printer, Trash2, Upload } from 'lucide-react';
import { Banner, Button, Checkbox, DataGrid, Dialog, Field, Input, Panel, Select, StatusBadge, Switch, Textarea, useAnnounce, useToast, type Chip } from '@storefront/ui';
import type { Category, Product, ViewFilters } from '../../api';
import { FilterBar } from '../../components/FilterBar';
import { SavedViews } from '../../components/SavedViews';
import { exportTable, majorAmount } from '../../lib/report-csv';
import { useSession } from '../../state/session';
import { useMoney } from '../../components/useMoney';
import { ProductArtwork } from '../../components/ProductArtwork';
import { PageHead } from '../../components/PageHead';
import { QueryBoundary } from '../../components/QueryBoundary';
import { CatalogImportBody, useCatalogImport } from './CatalogImport';
import { safeReturnTo } from '../barcodes/link';
import { useLinkPrompt } from '../../lib/scan/link-store';
import { useScanHandler } from '../../lib/scan/ScanProvider';
import { useResolveScan } from '../../lib/scan/useCatalogResolver';
import { VariantBarcodeField, aliasesFor, barcodeBlock, formScanOutcome } from './VariantBarcodeField';
import { describeError, type FriendlyError } from '../../lib/errors';
import { fuzzySearch } from '../../lib/fuzzy';
import { calculateMarginBps } from '@storefront/domain';
import { formatMoney, minorDigits, parseMajor } from '../../lib/money';
import { BulkCatalogEditor } from './BulkCatalogEditor';
import { shopAdminApi } from '../../api/shop-admin';
import { SHOP_SETTINGS_KEY } from '../shop/shop-keys';

type VariantDraft = { id?: string; name: string; sku: string; barcode: string; unit: string; taxCode: string; price: string; cost: string; taxPct: string; taxMode: 'exclusive' | 'inclusive'; trackStock: boolean };
const emptyVariant = (): VariantDraft => ({ name: 'Default', sku: '', barcode: '', unit: 'pcs', taxCode: '', price: '', cost: '', taxPct: '', taxMode: 'exclusive', trackStock: true });

function ProductSheet({ product, categories, open, onClose, initialBarcode, onSaved }: { product: Product | null; categories: Category[]; open: boolean; onClose: () => void; initialBarcode?: string; onSaved?: (created: boolean) => void }) {
  const { api, me, can, mode } = useSession();
  const { currency, locale } = useMoney();
  const qc = useQueryClient();
  const toast = useToast();
  const digits = minorDigits(currency, locale);
  // The online shop exists only against the real API; the demo has none, so these controls are not offered there.
  const shopFields = mode === 'live';
  const shopSettings = useQuery({ queryKey: SHOP_SETTINGS_KEY, queryFn: () => shopAdminApi.getSettings(), enabled: open && shopFields && can('shop:manage'), staleTime: 30_000 });
  const [shopVisible, setShopVisible] = useState(product?.shopVisible ?? true);
  const [shopFeatured, setShopFeatured] = useState(product?.shopFeatured ?? false);
  const [shopDescription, setShopDescription] = useState(product?.shopDescription ?? '');
  const [shopSort, setShopSort] = useState(product?.shopSort != null ? String(product.shopSort) : '');
  const shopSortValue = shopSort.trim() === '' ? null : /^-?\d+$/.test(shopSort.trim()) && Math.abs(Number(shopSort)) <= 1_000_000 ? Number(shopSort) : undefined;
  const [name, setName] = useState(product?.name ?? '');
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? '');
  const [brand, setBrand] = useState(product?.brand ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [active, setActive] = useState(product?.active ?? true);
  const [variants, setVariants] = useState<VariantDraft[]>(product?.variants.map((v) => ({ id: v.id, name: v.name, sku: v.sku, barcode: v.barcode ?? '', unit: v.unit ?? 'pcs', taxCode: v.taxCode ?? '', price: (v.priceMinor / 10 ** digits).toFixed(digits), cost: v.costMinor ? (v.costMinor / 10 ** digits).toFixed(digits) : '', taxPct: v.taxRateBps !== undefined ? String(v.taxRateBps / 100) : '', taxMode: v.taxMode ?? 'exclusive', trackStock: v.trackStock })) ?? [{ ...emptyVariant(), barcode: initialBarcode ?? '' }]);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [busy, setBusy] = useState(false);
  const readOnly = !can('catalog:write');
  const allProducts = useQuery({ queryKey: ['products', 'all'], queryFn: () => api.listAllProducts() });
  const [focusIdx, setFocusIdx] = useState(0);
  const announce = useAnnounce();
  const canPrice = can('catalog:price');
  const parsed = variants.map((v) => ({
    price: parseMajor(v.price, currency, locale),
    cost: v.cost.trim() === '' ? 0 : parseMajor(v.cost, currency, locale),
    tax: v.taxPct === '' ? undefined : Math.round(Number(v.taxPct) * 100),
  }));
  const invalid = (shopFields && shopSortValue === undefined) || !name.trim() || variants.some((v, i) => !v.sku.trim() || !v.name.trim() || parsed[i]!.price === null || parsed[i]!.cost === null || (parsed[i]!.tax !== undefined && !(parsed[i]!.tax! >= 0 && parsed[i]!.tax! <= 10000)));

  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [currentImage, setCurrentImage] = useState<string | null>(product?.imageUrl ?? null);
  const photoInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (photoPreview) URL.revokeObjectURL(photoPreview); }, [photoPreview]);
  const choosePhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhotoError(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setPhotoError('Use a PNG, JPEG or WebP image.'); return; }
    if (file.size > 2 * 1024 * 1024) { setPhotoError('Photos can be up to 2 MB. Choose a smaller image.'); return; }
    if (!product) { setPhoto(file); setPhotoPreview(URL.createObjectURL(file)); return; } // uploaded right after the product is created
    setPhotoBusy(true);
    try { const updated = await api.uploadProductImage(product.id, file); setCurrentImage(updated.imageUrl ?? null); await qc.invalidateQueries({ queryKey: ['products'] }); await qc.invalidateQueries({ queryKey: ['catalog'] }); toast.show('Photo updated'); }
    catch (e) { setPhotoError(describeError(e).message); } finally { setPhotoBusy(false); }
  };
  const removePhoto = async () => {
    if (!product) { setPhoto(null); setPhotoPreview(null); return; }
    setPhotoBusy(true); setPhotoError(null);
    try { await api.removeProductImage(product.id); setCurrentImage(null); await qc.invalidateQueries({ queryKey: ['products'] }); await qc.invalidateQueries({ queryKey: ['catalog'] }); toast.show('Photo removed'); }
    catch (e) { setPhotoError(describeError(e).message); } finally { setPhotoBusy(false); }
  };
  const save = async () => {
    for (const [i, v] of variants.entries()) {
      const block = barcodeBlock(v.barcode, allProducts.data ?? [], v.id, product?.variants.find((x) => x.id === v.id)?.barcode);
      if (block) { setError({ kind: 'validation', title: 'Check the barcode', message: `Variant ${i + 1} barcode: ${block}`, retryable: false, code: 'barcode_invalid', fieldErrors: {}, details: null }); return; }
    }
    setBusy(true); setError(null);
    let createdId: string | null = null;
    try {
      if (!product) {
        if(!canPrice) throw new Error('Only owners or managers can create priced products.');
        const created = await api.createProduct({ name: name.trim(), categoryId: categoryId || null, brand: brand.trim() || null, description: description.trim() || null,
          ...(shopFields ? { shopVisible, shopFeatured, shopDescription: shopDescription.trim() || null, shopSort: shopSortValue ?? null } : {}),
          variants: variants.map((v, i) => ({ name: v.name.trim(), sku: v.sku.trim(), barcode: v.barcode.trim() || null, unit: v.unit.trim() || 'pcs', taxCode: v.taxCode.trim() || null, priceMinor: parsed[i]!.price!, costMinor: parsed[i]!.cost ?? 0, currency, taxRateBps: parsed[i]!.tax ?? me?.organization?.defaultTaxRateBps ?? 0, taxMode: v.taxMode, trackStock: v.trackStock })) });
        createdId = created.id;
      } else {
        await api.updateProduct(product.id, { name: name.trim(), categoryId: categoryId || null, brand: brand.trim() || null, description: description.trim() || null, active,
          ...(shopFields ? { shopVisible, shopFeatured, shopDescription: shopDescription.trim() || null, shopSort: shopSortValue ?? null } : {}) });
        for (const [i, v] of variants.entries()) {
          const body = { name: v.name.trim(), sku: v.sku.trim(), barcode: v.barcode.trim() || null, unit: v.unit.trim() || 'pcs', taxCode: v.taxCode.trim() || null, trackStock: v.trackStock,
            ...(canPrice ? { priceMinor: parsed[i]!.price!, costMinor: parsed[i]!.cost ?? 0, taxRateBps: parsed[i]!.tax, taxMode: v.taxMode } : {}) };
          if (v.id) {
            const previous=product.variants.find(x=>x.id===v.id);
            const {barcode,sku,...other}=body;
            await api.updateVariant(v.id,{...other,...(barcode===(previous?.barcode??null)?{}:{barcode}),...(sku===previous?.sku?{}:{sku})});
          }
          else {
            if (!canPrice) throw new Error('Only owners or managers can add priced variants.');
            await api.createVariant({ productId: product.id, ...body, currency,
              priceMinor: parsed[i]!.price!, costMinor: parsed[i]!.cost ?? 0, taxRateBps: parsed[i]!.tax ?? 0, taxMode: v.taxMode });
          }
        }
      }
      if (!product && photo) {
        try { await api.uploadProductImage(createdId!, photo); }
        catch (e) { toast.show(`Product created, but the photo could not be uploaded: ${describeError(e).message}`, 'danger'); }
      }
      await qc.invalidateQueries({ queryKey: ['products'] }); await qc.invalidateQueries({ queryKey: ['catalog'] });
      toast.show(product ? 'Product updated' : 'Product created'); onSaved?.(!product); onClose();
    } catch (e) { setError(describeError(e)); } finally { setBusy(false); }
  };
  const upd = (i: number, patch: Partial<VariantDraft>) => setVariants((vs) => vs.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  // While the form is open a scan fills the barcode of the variant you were last working on.
  useScanHandler({ modal: true, enabled: open && !readOnly, onScan: (e) => {
    if (nestedDialogOpen()) return; // a confirmation is on top of the form
    const i = Math.min(focusIdx, variants.length - 1);
    const outcome = formScanOutcome(variants[i]?.barcode ?? '', e.code);
    if (outcome === 'set') { upd(i, { barcode: e.code }); announce(`Barcode ${e.code} filled in for variant ${i + 1}.`); }
    else if (outcome === 'same') announce('That barcode is already set.');
    else { const m = `Variant ${i + 1} already has a barcode. Clear it first, or add this one as an alternate code.`; toast.show(m, 'danger'); announce(m, true); }
  } });

  return (
    <Dialog sheet open={open} onClose={onClose} title={product ? 'Edit product' : 'New product'} dismissible={!busy}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>{!readOnly ? <Button loading={busy} disabled={invalid} onClick={save}>{product ? 'Save changes' : 'Create product'}</Button> : null}</>}>
      <div className="stack">
        {readOnly ? <Banner tone="info">Your role can view the catalog but not change it.</Banner> : null}
        {error ? <Banner tone="danger" title={error.title}>{error.message}{Object.values(error.fieldErrors).length ? ` ${Object.values(error.fieldErrors).join(' ')}` : ''}</Banner> : null}
        <Field label="Name" required><Input value={name} disabled={readOnly} onChange={(e) => setName(e.target.value)} data-autofocus /></Field>
        <div className="sf-form-grid">
          <Field label="Category"><Select value={categoryId} disabled={readOnly} onChange={(e) => setCategoryId(e.target.value)}><option value="">Uncategorised</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label="Brand"><Input value={brand} disabled={readOnly} placeholder="Optional brand" onChange={(e) => setBrand(e.target.value)} /></Field>
        </div>
        <Field label="Description"><Textarea value={description} disabled={readOnly} onChange={(e) => setDescription(e.target.value)} style={{ minHeight: 72 }} /></Field>
        <div className="stack" style={{ gap: 8 }}>
          <span className="sf-label">Photo</span>
          <div className="photo-row">
            <div className="photo-preview"><ProductArtwork name={name || 'Product'} variantId={product?.variants[0]?.id} imageUrl={photoPreview ?? currentImage} /></div>
            <div className="stack" style={{ gap: 8 }}>
              <input ref={photoInput} type="file" accept="image/png,image/jpeg,image/webp" className="sf-sr-only" aria-label="Choose a product photo" tabIndex={-1} onChange={(e) => { void choosePhoto(e.target.files?.[0]); e.target.value = ''; }} />
              <div className="row">
                <Button variant="secondary" size="sm" icon={<ImagePlus size={16} aria-hidden />} loading={photoBusy} disabled={readOnly} onClick={() => photoInput.current?.click()}>{currentImage || photo ? 'Replace photo' : 'Upload photo'}</Button>
                {(currentImage || photo) && !readOnly ? <Button variant="ghost" size="sm" disabled={photoBusy} onClick={() => void removePhoto()}>Remove</Button> : null}
              </div>
              <span className="sf-hint">PNG, JPEG or WebP, up to 2 MB.{!product ? ' It is uploaded when you create the product.' : ''}</span>
              {photoError ? <span className="sf-error-text" role="alert">{photoError}</span> : null}
            </div>
          </div>
        </div>
        {shopFields ? (
          <fieldset className="sf-panel" style={{ padding: 16, margin: 0 }}>
            <legend className="sf-label" style={{ padding: '0 6px' }}>Online shop</legend>
            <div className="stack" style={{ gap: 12 }}>
              {shopSettings.data && !shopSettings.data.enabled ? <Banner tone="info" title="Your shop is closed">Nothing is visible to shoppers yet. These choices apply as soon as you open the shop in Settings.</Banner> : null}
              <Switch checked={shopVisible} disabled={readOnly} onChange={(e) => setShopVisible(e.target.checked)} label="Show in shop" />
              <span className="sf-hint">{shopVisible ? 'Shoppers can see and order this product.' : 'Hidden from the shop. It is still sold at the register.'}</span>
              <Switch checked={shopFeatured && shopVisible} disabled={readOnly || !shopVisible} onChange={(e) => setShopFeatured(e.target.checked)} label="Feature in shop" />
              <span className="sf-hint">Shown in the Featured row on your shop's home page.</span>
              <Field label="Shop description" hint={`The only text shoppers see. The internal description is never shown in the shop. ${shopDescription.length}/2000`}><Textarea value={shopDescription} maxLength={2000} disabled={readOnly} onChange={(e) => setShopDescription(e.target.value)} style={{ minHeight: 72 }} /></Field>
              <Field label="Shop sort order" error={shopSortValue === undefined ? 'Use a whole number, or leave it empty.' : null} hint="Lower numbers come first. Leave empty to sort by name."><Input inputMode="numeric" value={shopSort} disabled={readOnly} onChange={(e) => setShopSort(e.target.value)} style={{ maxWidth: 160 }} /></Field>
            </div>
          </fieldset>
        ) : null}
        {product ? <Switch checked={active} disabled={readOnly} onChange={(e) => setActive(e.target.checked)} label={active ? 'Active — sellable at the register' : 'Inactive — hidden from the register'} /> : null}
        <h3>Variants & pricing</h3>
        {variants.map((v, i) => {
          const pVal = parsed[i]!.price;
          const cVal = parsed[i]!.cost;
          const taxBps = parsed[i]!.tax ?? me?.organization?.defaultTaxRateBps ?? 0;
          const netPrice = pVal !== null ? (v.taxMode === 'inclusive' ? Math.round((pVal * 10000) / (10000 + taxBps)) : pVal) : null;
          const profit = netPrice !== null && cVal !== null ? netPrice - cVal : null;
          const marginBps = netPrice !== null && cVal !== null ? calculateMarginBps(netPrice, cVal) : 0;
          return (
          <fieldset key={v.id ?? `new-${i}`} className="sf-panel" style={{ padding: 16, margin: 0 }} onFocusCapture={() => setFocusIdx(i)}>
            <legend className="sf-label" style={{ padding: '0 6px' }}>Variant {i + 1}</legend>
            <div className="sf-form-grid">
              <Field label="Variant name" required><Input value={v.name} disabled={readOnly} onChange={(e) => upd(i, { name: e.target.value })} /></Field>
              <Field label="SKU" required><Input value={v.sku} disabled={readOnly} onChange={(e) => upd(i, { sku: e.target.value })} /></Field>
              <VariantBarcodeField variantId={v.id} value={v.barcode} onChange={(b) => upd(i, { barcode: b })} aliases={aliasesFor(allProducts.data ?? [], v.id, product?.variants.find((x) => x.id === v.id)?.barcodeAliases ?? [])} readOnly={readOnly} canWrite={can('catalog:write')} products={allProducts.data ?? []} onAliasesChanged={() => { void qc.invalidateQueries({ queryKey: ['products'] }); void qc.invalidateQueries({ queryKey: ['catalog'] }); }} />
              <Field label="Unit"><Input value={v.unit} disabled={readOnly} placeholder="pcs, kg, ltr…" onChange={(e) => upd(i, { unit: e.target.value })} /></Field>
              <Field label="Tax code (HSN/SAC)"><Input value={v.taxCode} disabled={readOnly} placeholder="Optional" onChange={(e) => upd(i, { taxCode: e.target.value })} /></Field>
              <Field label={`Price (${currency})`} required error={v.price && parsed[i]!.price === null ? `Use up to ${digits} decimals, e.g. ${formatMoney(123456, currency, locale)}` : undefined}><Input inputMode="decimal" value={v.price} disabled={readOnly || !canPrice} onChange={(e) => upd(i, { price: e.target.value })} /></Field>
              {canPrice ? <Field label={`Cost (${currency})`} error={v.cost && parsed[i]!.cost === null ? 'Invalid cost' : undefined}><Input inputMode="decimal" value={v.cost} disabled={readOnly} onChange={(e) => upd(i, { cost: e.target.value })} /></Field> : null}
              <Field label="Tax rate (%)" hint="Applied to this variant"><Input inputMode="decimal" value={v.taxPct} disabled={readOnly || !canPrice} onChange={(e) => upd(i, { taxPct: e.target.value })} /></Field>
              <Field label="Price includes tax"><Select value={v.taxMode} disabled={readOnly || !canPrice} onChange={(e) => upd(i, { taxMode: e.target.value as 'exclusive'|'inclusive' })}><option value="exclusive">No — add tax at checkout</option><option value="inclusive">Yes — extract tax from price</option></Select></Field>
              <div style={{ alignSelf: 'end' }}><Switch checked={v.trackStock} disabled={readOnly} onChange={(e) => upd(i, { trackStock: e.target.checked })} label="Track stock" /></div>
            </div>
            {canPrice && profit !== null ? (
              <div className="row" style={{ marginTop: 10, gap: 8 }}>
                {profit < 0 ? (
                  <StatusBadge tone="danger">Below cost ({formatMoney(profit, currency, locale)} · {(marginBps / 100).toFixed(1)}%)</StatusBadge>
                ) : (
                  <StatusBadge tone="success">Gross profit {formatMoney(profit, currency, locale)} ({(marginBps / 100).toFixed(1)}% ex-tax margin)</StatusBadge>
                )}
              </div>
            ) : null}
            {!v.id && variants.length > 1 && !readOnly && canPrice ? <Button variant="ghost" size="sm" icon={<Trash2 size={16} aria-hidden />} onClick={() => setVariants((vs) => vs.filter((_, j) => j !== i))}>Remove variant</Button> : null}
          </fieldset>
          );
        })}
        {!readOnly && canPrice ? <Button variant="secondary" icon={<Plus size={18} aria-hidden />} onClick={() => setVariants((vs) => [...vs, { ...emptyVariant(), name: '' }])}>Add variant</Button> : null}
      </div>
    </Dialog>
  );
}

function ImportDialog({ categories, open, onClose }: { categories: Category[]; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const imp = useCatalogImport({ categories: categories.map((c) => c.name) });

  const handleCommit = async () => {
    const r = await imp.runCommit();
    if (!r) return;
    const parts = [
      r.created > 0 ? `${r.created} created` : null,
      (r.updated ?? 0) > 0 ? `${r.updated} updated` : null,
      (r.skipped ?? 0) > 0 ? `${r.skipped} skipped` : null,
    ].filter(Boolean);
    const message = r.deliveryReference
      ? `Physical delivery ${r.deliveryReference} recorded`
      : 'Catalog imported';
    toast.show(parts.length ? `${message} (${parts.join(', ')})` : r.deliveryReference ? message : 'Import finished');
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['products'] }),
      qc.invalidateQueries({ queryKey: ['categories'] }),
      qc.invalidateQueries({ queryKey: ['inventory'] }),
      qc.invalidateQueries({ queryKey: ['catalog'] }),
    ]);
    imp.clearSource();
    onClose();
  };

  return (
    <Dialog
      wide
      open={open}
      onClose={onClose}
      title="Import products from Excel or CSV"
      description="Download our Excel template, upload a WooCommerce Product CSV export, or paste rows below. Nothing is modified until you review and confirm."
      dismissible={!imp.busy}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={imp.busy}>Close</Button>
          {!imp.preview ? (
            <Button loading={imp.busy} disabled={!imp.hasSource} onClick={() => void imp.runPreview()}>
              Preview
            </Button>
          ) : (
            <Button
              loading={imp.busy}
              disabled={!imp.readyToCommit}
              onClick={() => void handleCommit()}
            >
              Import {imp.preview.validCount} valid rows
            </Button>
          )}
        </>
      )}
    >
      <CatalogImportBody state={imp} />
    </Dialog>
  );
}

export function Products() {
  const { api, can } = useSession();
  const { fmt } = useMoney();
  const qc = useQueryClient();
  const toast = useToast();
  const products = useQuery({ queryKey: ['products', 'all'], queryFn: () => api.listAllProducts() });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api.listCategories(), staleTime: 60_000 });
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [barcode, setBarcode] = useState<'all' | 'with' | 'missing'>('all');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [viewName, setViewName] = useState<string | null>(null);
  const [editing, setEditing] = useState<Product | null | 'new'>(null);
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkCat, setBulkCat] = useState('');
  const [bulkEditor, setBulkEditor] = useState(false);
  const [newCat, setNewCat] = useState<string | null>(null);
  const canWrite = can('catalog:write');
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [seed, setSeed] = useState<{ barcode?: string; returnTo?: string } | null>(null);
  useEffect(() => { // "Create new product with this code": /products?new=1&barcode=…&return=…
    if (params.get('new') !== '1' || !canWrite) return;
    setSeed({ barcode: params.get('barcode')?.slice(0, 80) || undefined, returnTo: safeReturnTo(params.get('return')) ?? undefined });
    setEditing('new'); setParams({}, { replace: true });
  }, [params, canWrite, setParams]);
  useEffect(() => { // /products?focus=<variantId>: open the product that owns that variant (from a scan elsewhere)
    const focus = params.get('focus');
    if (!focus || !products.data) return;
    const match = products.data.find((p) => p.variants.some((v) => v.id === focus));
    if (match) setEditing(match); else toast.show('That product is no longer in the catalog. It may have been deleted or archived.', 'danger');
    setParams({}, { replace: true });
  }, [params, products.data, setParams, toast]);
  const openScanned = useResolveScan({ onHit: (hit) => setEditing(hit.product) });
  useScanHandler({ enabled: !editing && !bulkEditor, onScan: (e) => void openScanned(e.code) });
  const catName = useMemo(() => new Map((categories.data ?? []).map((c) => [c.id, c.name])), [categories.data]);

  const { currency, locale } = useMoney();
  const lo = minPrice.trim() ? parseMajor(minPrice, currency, locale) : undefined;
  const hi = maxPrice.trim() ? parseMajor(maxPrice, currency, locale) : undefined;
  const priceError = (minPrice.trim() && lo === null) || (maxPrice.trim() && hi === null) ? 'Enter an amount like 250 or 250.50.' : lo != null && hi != null && lo > hi ? 'The lowest price is more than the highest.' : null;
  const rows = useMemo(() => {
    const list = (products.data ?? []).filter((p) => (!cat || (cat === '__none' ? !p.categoryId : p.categoryId === cat))
      && (status === 'all' || (status === 'active') === p.active)
      && (barcode === 'all' || (barcode === 'with') === p.variants.every((v) => !!v.barcode))
      && (lo == null || p.variants.some((v) => v.priceMinor >= lo)) && (hi == null || p.variants.some((v) => v.priceMinor <= hi)));
    if (!q.trim()) return list;
    const idx = list.flatMap((p) => p.variants.map((v) => ({ id: p.id, name: p.name, sku: v.sku, barcode: v.barcode, barcodeAliases:v.barcodeAliases })));
    const hits = new Set(fuzzySearch(idx, q, 500).map((h) => h.id));
    return list.filter((p) => hits.has(p.id));
  }, [products.data, q, cat, status, barcode, lo, hi]);
  const missingBarcodes = useMemo(() => (products.data ?? []).filter((p) => p.active && p.variants.some((v) => !v.barcode)).length, [products.data]);
  const touch = (fn: () => void) => { setViewName(null); fn(); };
  const clearAll = () => touch(() => { setQ(''); setCat(''); setStatus('all'); setBarcode('all'); setMinPrice(''); setMaxPrice(''); });
  const chips: Chip[] = [
    ...(q.trim() ? [{ id: 'q', label: `Search: ${q.trim()}`, onRemove: () => touch(() => setQ('')) }] : []),
    ...(cat ? [{ id: 'cat', label: `Category: ${cat === '__none' ? 'Uncategorised' : catName.get(cat) ?? 'Unknown'}`, onRemove: () => touch(() => setCat('')) }] : []),
    ...(status !== 'all' ? [{ id: 'status', label: `Status: ${status === 'active' ? 'Active' : 'Inactive'}`, onRemove: () => touch(() => setStatus('all')) }] : []),
    ...(barcode !== 'all' ? [{ id: 'barcode', label: barcode === 'with' ? 'All variants have a barcode' : 'Missing a barcode', onRemove: () => touch(() => setBarcode('all')) }] : []),
    ...(minPrice.trim() ? [{ id: 'min', label: `Price from ${minPrice}`, onRemove: () => touch(() => setMinPrice('')) }] : []),
    ...(maxPrice.trim() ? [{ id: 'max', label: `Price up to ${maxPrice}`, onRemove: () => touch(() => setMaxPrice('')) }] : []),
  ];
  const current = { q, cat, status, barcode, minPrice, maxPrice };
  const apply = (name: string, v: ViewFilters) => { setViewName(name); setQ(String(v.q ?? '')); setCat(String(v.cat ?? '')); setStatus((v.status as typeof status) ?? 'all'); setBarcode((v.barcode as typeof barcode) ?? 'all'); setMinPrice(String(v.minPrice ?? '')); setMaxPrice(String(v.maxPrice ?? '')); };
  const canSeeCost = can('catalog:price');
  const exportCsv = () => exportTable({
    filename: `products-${new Date().toISOString().slice(0, 10)}.csv`, title: 'Products', period: chips.length ? chips.map((c) => String(c.label)).join(' · ') : 'All products',
    header: ['Product', 'Variant', 'SKU', 'Barcode', 'Category', 'Brand', `Price (${currency})`, ...(canSeeCost ? [`Cost (${currency})`] : []), 'Tax rate (%)', 'Tracks stock', 'Status'],
    rows: rows.flatMap((pr) => pr.variants.map((v) => [pr.name, v.name, v.sku, v.barcode ?? '', catName.get(pr.categoryId ?? '') ?? 'Uncategorised', pr.brand ?? '', majorAmount(v.priceMinor, currency, locale), ...(canSeeCost ? [majorAmount(v.costMinor ?? 0, currency, locale)] : []), v.taxRateBps !== undefined ? (v.taxRateBps / 100).toFixed(2) : '', v.trackStock ? 'Yes' : 'No', pr.active ? 'Active' : 'Inactive'])),
  });

  const bulk = useMutation({
    mutationFn: async (patch: Partial<Pick<Product, 'categoryId' | 'active'>>) => {
      const failed: string[] = [];
      for (const id of selected) { try { await api.updateProduct(id, patch); } catch { failed.push(id); } }
      return failed;
    },
    onSuccess: async (failed) => { await qc.invalidateQueries({ queryKey: ['products'] }); await qc.invalidateQueries({ queryKey: ['catalog'] }); toast.show(failed.length ? `${failed.length} product(s) could not be updated.` : 'Bulk update complete', failed.length ? 'danger' : 'neutral'); setSelected(new Set()); },
  });
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="page">
      <PageHead art="bags" title="Products" subtitle="Your catalog: products, variants, SKUs, barcodes and prices." actions={
        <div className="row">
          <Button variant="secondary" icon={<Printer size={18} aria-hidden />} disabled={rows.length === 0} onClick={() => { const { ids, truncated } = variantIdsForSelection(products.data ?? [], selected, 200); if (truncated) toast.show('Only the first 200 variants were sent to the labels page. Print the rest in a second batch.'); navigate('/labels', { state: { variantIds: ids } }); }}>Print labels</Button>
          {can('catalog:price') ? <><Button variant="secondary" icon={<Upload size={18} aria-hidden />} onClick={() => setImporting(true)}>Import Excel / CSV</Button><Button icon={<Plus size={18} aria-hidden />} onClick={() => setEditing('new')}>New product</Button></> : null}
        </div>
      } />
      <Panel flush>
        <FilterBar searchLabel="Search" placeholder="Name, SKU or barcode" search={q} onSearch={(v) => touch(() => setQ(v))} chips={chips} onClear={clearAll}
          searchHelp={undefined}
          actions={<>
            <SavedViews scope="products" current={current} active={viewName} hasFilters={chips.length > 0} onApply={apply} />
            <Button variant="secondary" icon={<Download size={18} aria-hidden />} disabled={!rows.length} onClick={exportCsv}>Export CSV</Button>
            {canWrite ? <Button variant="ghost" onClick={() => setNewCat('')}>New category</Button> : null}
          </>}
          filters={<>
            <Field label="Category"><Select value={cat} onChange={(e) => touch(() => setCat(e.target.value))}><option value="">All categories</option><option value="__none">Uncategorised</option>{(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            <Field label="Status"><Select value={status} onChange={(e) => touch(() => setStatus(e.target.value as typeof status))}><option value="all">Active and inactive</option><option value="active">Active only</option><option value="inactive">Inactive only</option></Select></Field>
            <Field label="Barcodes" hint={missingBarcodes ? `${missingBarcodes} active product${missingBarcodes === 1 ? ' is' : 's are'} missing a barcode.` : 'Every active product has a barcode.'}><Select value={barcode} onChange={(e) => touch(() => setBarcode(e.target.value as typeof barcode))}><option value="all">Any</option><option value="with">All variants have one</option><option value="missing">Some variant is missing one</option></Select></Field>
            <Field label="Price from" error={priceError}><Input inputMode="decimal" placeholder="0" value={minPrice} onChange={(e) => touch(() => setMinPrice(e.target.value))} /></Field>
            <Field label="Price up to"><Input inputMode="decimal" placeholder="Any" value={maxPrice} onChange={(e) => touch(() => setMaxPrice(e.target.value))} /></Field>
          </>} />
        {selected.size > 0 && canWrite ? (
          <div className="toolbar" role="region" aria-label="Bulk actions" style={{ background: 'var(--green-soft)' }}>
            <strong>{selected.size} selected</strong>
            <Select aria-label="Bulk set category" value={bulkCat} onChange={(e) => setBulkCat(e.target.value)} style={{ width: 'auto' }}><option value="">Set category…</option>{(categories.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            <Button size="sm" variant="secondary" disabled={!bulkCat} loading={bulk.isPending} onClick={() => bulk.mutate({ categoryId: bulkCat })}>Apply category</Button>
            <Button size="sm" variant="secondary" loading={bulk.isPending} onClick={() => bulk.mutate({ active: true })}>Activate</Button>
            <Button size="sm" variant="secondary" loading={bulk.isPending} onClick={() => bulk.mutate({ active: false })}>Deactivate</Button>
            {can('catalog:price') ? <Button size="sm" onClick={() => setBulkEditor(true)}>Prices & costs…</Button> : null}
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
          </div>
        ) : null}
        <QueryBoundary query={products} rows={6} label="Loading products">{() => (
          <DataGrid<Product> caption="Products" rows={rows} rowKey={(p) => p.id} onRowActivate={(p) => setEditing(p)}
            emptyTitle={chips.length ? 'No products match these filters' : 'No products yet'} emptyBody={canWrite ? 'Create a product or import an Excel/CSV file to get started.' : 'Ask a manager to add products.'}
            footer={<span>{rows.length} product{rows.length === 1 ? '' : 's'}</span>}
            columns={[
              ...(canWrite ? [{ key: 'sel', header: 'Select', render: (p: Product) => <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><Checkbox aria-label={`Select ${p.name}`} label={<span className="sf-sr-only">Select {p.name}</span>} checked={selected.has(p.id)} onChange={() => toggle(p.id)} /></span> }] : []),
              { key: 'n', header: 'Product', sortValue: (p) => p.name, render: (p) => <div className="catalog-product"><ProductArtwork compact name={p.name} category={catName.get(p.categoryId ?? '')} variantId={p.variants[0]?.id} imageUrl={p.imageUrl} /><div><span className="cell-strong">{p.name}</span><span className="cell-sub">{p.variants.length} variant{p.variants.length === 1 ? '' : 's'} · {p.variants.map((v) => v.sku).join(', ')}</span></div></div> },
              { key: 'c', header: 'Category', sortValue: (p) => catName.get(p.categoryId ?? '') ?? '', render: (p) => catName.get(p.categoryId ?? '') ?? <span className="muted">Uncategorised</span> },
              { key: 'p', header: 'Price', align: 'right', sortValue: (p) => Math.min(...p.variants.map((v) => v.priceMinor)), render: (p) => { const ps = p.variants.map((v) => v.priceMinor); const lo = Math.min(...ps); const hi = Math.max(...ps); return lo === hi ? fmt(lo) : `${fmt(lo)} – ${fmt(hi)}`; } },
              { key: 's', header: 'Status', render: (p) => <span className="row" style={{ gap: 6 }}><StatusBadge tone={p.active ? 'success' : 'neutral'}>{p.active ? 'Active' : 'Inactive'}</StatusBadge>{p.shopVisible === false ? <StatusBadge tone="info">Not in shop</StatusBadge> : null}</span> },
            ]} />
        )}</QueryBoundary>
      </Panel>
      {editing ? <ProductSheet key={editing === 'new' ? 'new' : editing.id} product={editing === 'new' ? null : editing} categories={categories.data ?? []} open initialBarcode={editing === 'new' ? seed?.barcode : undefined}
        onClose={() => { setEditing(null); setSeed(null); }}
        onSaved={(created) => { if (created && seed?.barcode && seed.returnTo) { useLinkPrompt.getState().setReplay({ code: seed.barcode, path: seed.returnTo.split('?')[0]! }); navigate(seed.returnTo); } }} /> : null}
      <ImportDialog categories={categories.data ?? []} open={importing} onClose={() => setImporting(false)} />
      <Dialog open={newCat !== null} onClose={() => setNewCat(null)} title="New category" footer={<><Button variant="secondary" onClick={() => setNewCat(null)}>Cancel</Button><Button disabled={!newCat?.trim()} onClick={async () => { try { await api.createCategory(newCat!.trim()); await qc.invalidateQueries({ queryKey: ['categories'] }); setNewCat(null); } catch (e) { toast.show(describeError(e).message, 'danger'); } }}>Create</Button></>}>
        <Field label="Category name"><Input value={newCat ?? ''} onChange={(e) => setNewCat(e.target.value)} data-autofocus /></Field>
      </Dialog>
      {bulkEditor ? <BulkCatalogEditor products={(products.data ?? []).filter(p=>selected.has(p.id))} categories={categories.data ?? []} onClose={()=>setBulkEditor(false)} onDone={async()=>{await Promise.all([qc.invalidateQueries({queryKey:['products']}),qc.invalidateQueries({queryKey:['catalog']})]);setSelected(new Set());}}/> : null}
    </div>
  );
}
