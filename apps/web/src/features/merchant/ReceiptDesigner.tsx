import { useMemo, useState } from 'react';
import { Banner, Button, Field, Input, Panel, Select, Switch, Textarea } from '@storefront/ui';
import type { OrderLine, Receipt } from '../../api';
import { formatMoney } from '../../lib/money';
import { ReceiptDocument } from '../../lib/receipt/html';
import { buildReceiptModel } from '../../lib/receipt/model';
import { TEXT_LIMITS, clampAccent, contrastRatio, presetDefaults, resolveTemplate, type ReceiptPreset, type ReceiptSections, type ReceiptTemplate } from '../../lib/receipt/template';

type StoreRow = { id: string; name: string; address?: string | null; phone?: string | null; email?: string | null; website?: string | null };
export type ReceiptDesignerProps = {
  organization: { name: string; currency: string; taxId?: string | null; receiptHeader?: string | null; receiptFooter?: string | null; receiptTemplate?: unknown; logoUrl?: string | null };
  stores: StoreRow[];
  demo?: boolean;
  busy?: boolean;
  error?: string | null;
  onSave: (input: { template: ReceiptTemplate; logoUrl: string | null }) => Promise<void> | void;
  onSaveStore: (storeId: string, patch: { phone: string | null; email: string | null; website: string | null }) => Promise<void> | void;
  onUploadLogo: (file: File) => Promise<{ id: string; url: string }>;
};

const PRESET_CARDS: { id: ReceiptPreset; name: string; blurb: string }[] = [
  { id: 'simple', name: 'Simple', blurb: 'Black & white, compact. Best for thermal rolls.' },
  { id: 'beautiful', name: 'Beautiful', blurb: 'Colour accent, product photos and short descriptions.' },
  { id: 'detailed', name: 'Detailed Invoice', blurb: 'A4 tax invoice with tax table, warranty, terms and signatures.' },
];
const TOGGLES: [keyof ReceiptSections, string][] = [
  ['logo', 'Show logo'], ['storeContact', 'Store phone, email & website'], ['taxId', 'Tax ID'], ['customer', 'Customer'], ['sku', 'SKU'],
  ['productImage', 'Product images'], ['productDescription', 'Product descriptions'], ['taxBreakdown', 'Tax breakdown'], ['payments', 'Payments'],
  ['qr', 'QR to digital receipt'], ['warranty', 'Warranty details'], ['signature', 'Signature area'],
];
const HEX = /^#[0-9a-fA-F]{6}$/;
const art = (bg: string, fg: string, g: string) => 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="16" fill="${bg}"/><text x="48" y="62" font-size="44" text-anchor="middle" fill="${fg}" font-family="sans-serif">${g}</text></svg>`);

function sampleReceipt(org: ReceiptDesignerProps['organization'], store: StoreRow | undefined, logoUrl: string | null): Receipt {
  const l = (id: string, name: string, sku: string, price: number, extra: Partial<OrderLine>): OrderLine => ({ id, variantId: id, name, sku, quantity: 1, unitPriceMinor: price, discountMinor: 0, taxMinor: Math.round(price * 0.18 / 1.18), taxableMinor: price - Math.round(price * 0.18 / 1.18), totalMinor: price, ...extra });
  const lines = [
    l('1', 'Wireless earbuds', 'EAR-001', 499900, { imageUrl: art('#F3E3D3', '#8A4B22', 'E'), shortDescription: 'True wireless, 24h battery', serials: [{ id: 's', identifier: 'SN1', kind: 'serial', status: 'sold', warrantyExpiresAt: new Date(Date.now() + 365 * 86400000).toISOString() }] }),
    l('2', 'Steel water bottle', 'BOT-006', 169900, { imageUrl: art('#E1EEF1', '#2F6B7A', 'B'), shortDescription: 'Insulated steel, 750 ml' }),
  ];
  const total = lines.reduce((n, x) => n + x.totalMinor, 0), tax = lines.reduce((n, x) => n + x.taxMinor, 0);
  return {
    order: { id: 'sample', number: 'SAMPLE-0001', storeId: store?.id ?? '', createdAt: new Date().toISOString(), status: 'completed', currency: org.currency, subtotalMinor: total - tax, discountMinor: 0, taxMinor: tax, totalMinor: total, customerName: 'Sample customer', lines, payments: [{ id: 'p', method: 'cash', amountMinor: total + 100, changeMinor: 100 }] },
    store: { name: store?.name ?? 'Your store', address: store?.address, phone: store?.phone, email: store?.email, website: store?.website },
    organization: { name: org.name, taxId: org.taxId ?? 'GSTIN 29ABCDE1234F1Z5', receiptHeader: org.receiptHeader, receiptFooter: org.receiptFooter, logoUrl },
    printedAt: new Date().toISOString(),
  };
}

function Counter({ value, max }: { value: string; max: number }) { return <small className="muted">{value.length}/{max}</small>; }

/** Presentational designer: all state is local until Save; the wrapper in Settings supplies the real API. */
export function ReceiptDesignerView({ organization: org, stores, demo, busy, error, onSave, onSaveStore, onUploadLogo }: ReceiptDesignerProps) {
  const [draft, setDraft] = useState<ReceiptTemplate>(() => resolveTemplate(org.receiptTemplate, { header: org.receiptHeader, footer: org.receiptFooter }));
  const [accentText, setAccentText] = useState(draft.accent);
  const [logoUrl, setLogoUrl] = useState<string | null>(org.logoUrl ?? null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [paper, setPaper] = useState<'thermal' | 'a4'>(draft.defaultPaper);
  const [storeId, setStoreId] = useState(stores[0]?.id ?? '');
  const store = stores.find((s) => s.id === storeId);
  const [contact, setContact] = useState({ phone: store?.phone ?? '', email: store?.email ?? '', website: store?.website ?? '' });

  const set = (patch: Partial<ReceiptTemplate>) => setDraft((d) => ({ ...d, ...patch }));
  const setText = (k: keyof ReceiptTemplate['texts'], v: string) => setDraft((d) => ({ ...d, texts: { ...d.texts, [k]: v.slice(0, TEXT_LIMITS[k]) } }));
  const setShow = (k: keyof ReceiptSections, v: boolean) => setDraft((d) => ({ ...d, show: { ...d.show, [k]: v } }));
  const choosePreset = (p: ReceiptPreset) => {
    const d = presetDefaults(p);
    setDraft((cur) => ({ ...d, logoAssetId: cur.logoAssetId, texts: cur.texts, signature: { ...d.signature, label: cur.signature.label } }));
    setAccentText(d.accent); setPaper(d.defaultPaper);
  };
  const onAccent = (v: string) => { setAccentText(v); if (HEX.test(v)) set({ accent: v }); };
  const lowContrast = HEX.test(accentText) && contrastRatio(accentText, '#ffffff') < 4.5;
  const effective = useMemo(() => resolveTemplate(draft), [draft]);
  const model = useMemo(
    () => buildReceiptModel(sampleReceipt(org, { ...(store ?? { id: '', name: 'Your store' }), phone: contact.phone || null, email: contact.email || null, website: contact.website || null }, logoUrl), effective, { demo, labelOf: (l) => ({ name: l.name, sku: l.sku }), shareUrl: effective.show.qr ? 'https://example.test/shared-receipt#sample' : undefined }),
    [org, store, contact, logoUrl, effective, demo],
  );
  const fmt = (m: number) => formatMoney(m, org.currency);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true); setLogoError(null);
    try { const r = await onUploadLogo(file); setLogoUrl(r.url); set({ logoAssetId: r.id }); }
    catch (e) { setLogoError(e instanceof Error ? e.message : 'Logo upload failed.'); }
    finally { setUploading(false); }
  };
  const save = () => void onSave({ template: resolveTemplate({ ...draft, accent: HEX.test(accentText) ? clampAccent(accentText, draft.accent) : draft.accent }), logoUrl });

  return (
    <div className="grid-2">
      <div className="stack">
        {error ? <Banner tone="danger" title="Not saved">{error}</Banner> : null}
        <Panel title="Style" description="Pick a starting point. You can change anything below.">
          <div role="radiogroup" aria-label="Receipt style" className="stack">
            {PRESET_CARDS.map((c) => (
              <label key={c.id} className="option-card" style={{ cursor: 'pointer', borderColor: draft.preset === c.id ? 'var(--brand)' : undefined }}>
                <input type="radio" name="receipt-preset" checked={draft.preset === c.id} onChange={() => choosePreset(c.id)} aria-label={c.name} />
                <span><strong>{c.name}</strong><br /><small className="muted">{c.blurb}</small></span>
              </label>
            ))}
          </div>
          <div className="row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
            <Field label="Accent colour (hex)" hint={lowContrast ? undefined : 'Used for headings and totals.'}>
              <Input value={accentText} maxLength={7} onChange={(e) => onAccent(e.target.value)} />
            </Field>
            <input type="color" aria-label="Accent colour picker" value={HEX.test(accentText) ? accentText : '#111111'} onChange={(e) => onAccent(e.target.value)} />
            <Field label="Default paper"><Select value={draft.defaultPaper} onChange={(e) => { set({ defaultPaper: e.target.value as 'thermal' | 'a4' }); setPaper(e.target.value as 'thermal' | 'a4'); }}><option value="thermal">Thermal (80 mm)</option><option value="a4">A4</option></Select></Field>
          </div>
          {lowContrast ? <Banner tone="warn" title="Low contrast on white paper">It will be darkened to {clampAccent(accentText, draft.accent)} when saved.</Banner> : null}
        </Panel>
        <Panel title="Business details" description="Printed on every receipt. Store contact details are per store.">
          <div className="stack">
            <Field label="Header" hint="Defaults to your business name."><Input value={draft.texts.header} maxLength={TEXT_LIMITS.header} onChange={(e) => setText('header', e.target.value)} /></Field>
            <Counter value={draft.texts.header} max={TEXT_LIMITS.header} />
            {stores.length > 1 ? <Field label="Store"><Select value={storeId} onChange={(e) => { const s = stores.find((x) => x.id === e.target.value); setStoreId(e.target.value); setContact({ phone: s?.phone ?? '', email: s?.email ?? '', website: s?.website ?? '' }); }}>{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field> : null}
            <Field label="Store phone"><Input type="tel" value={contact.phone} maxLength={30} onChange={(e) => setContact({ ...contact, phone: e.target.value })} /></Field>
            <Field label="Store email"><Input type="email" value={contact.email} maxLength={120} onChange={(e) => setContact({ ...contact, email: e.target.value })} /></Field>
            <Field label="Store website"><Input value={contact.website} maxLength={120} onChange={(e) => setContact({ ...contact, website: e.target.value })} /></Field>
            <div><Button variant="secondary" disabled={!storeId} onClick={() => void onSaveStore(storeId, { phone: contact.phone.trim() || null, email: contact.email.trim() || null, website: contact.website.trim() || null })}>Save store details</Button></div>
            <Field label="Logo image" hint="PNG, JPEG or WebP. Resized to 400 px wide.">
              <input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
            </Field>
            {logoError ? <Banner tone="danger" title="Logo not changed">{logoError}</Banner> : null}
            {logoUrl ? <div><Button variant="secondary" size="sm" onClick={() => { setLogoUrl(null); set({ logoAssetId: null }); }}>Remove logo</Button></div> : null}
          </div>
        </Panel>
        <Panel title="Notes" description="Plain text only.">
          <div className="stack">
            <Field label="Footer"><Textarea value={draft.texts.footer} maxLength={TEXT_LIMITS.footer} placeholder="Thank you for shopping with us" onChange={(e) => setText('footer', e.target.value)} /></Field>
            <Counter value={draft.texts.footer} max={TEXT_LIMITS.footer} />
            <Field label="Warranty information"><Textarea value={draft.texts.warrantyNotes} maxLength={TEXT_LIMITS.warrantyNotes} onChange={(e) => setText('warrantyNotes', e.target.value)} /></Field>
            <Counter value={draft.texts.warrantyNotes} max={TEXT_LIMITS.warrantyNotes} />
            <Field label="Terms"><Textarea value={draft.texts.terms} maxLength={TEXT_LIMITS.terms} onChange={(e) => setText('terms', e.target.value)} /></Field>
            <Counter value={draft.texts.terms} max={TEXT_LIMITS.terms} />
          </div>
        </Panel>
        <Panel title="Sections">
          <div className="stack">
            {TOGGLES.map(([k, label]) => <Switch key={k} label={label} checked={draft.show[k]} onChange={(e) => setShow(k, e.target.checked)} />)}
            {draft.show.signature ? (
              <fieldset className="stack" style={{ border: 0, padding: 0 }}>
                <legend className="muted">Signature lines</legend>
                <Switch label="Customer signature" checked={draft.signature.customer} onChange={(e) => set({ signature: { ...draft.signature, customer: e.target.checked } })} />
                <Switch label="Authorised signatory" checked={draft.signature.authorised} onChange={(e) => set({ signature: { ...draft.signature, authorised: e.target.checked } })} />
                <Field label="Signatory label" hint="Defaults to “Authorised signatory”."><Input value={draft.signature.label} maxLength={60} onChange={(e) => set({ signature: { ...draft.signature, label: e.target.value } })} /></Field>
              </fieldset>
            ) : null}
          </div>
        </Panel>
        <div><Button loading={busy} onClick={save}>Save template</Button></div>
      </div>
      <Panel title="Preview" description="Sample data. The thermal printer prints a black-and-white version.">
        <div className="stack">
          <Field label="Preview paper"><Select value={paper} onChange={(e) => setPaper(e.target.value as 'thermal' | 'a4')}><option value="thermal">Thermal (80 mm)</option><option value="a4">A4</option></Select></Field>
          <div role="region" aria-label="Receipt preview" tabIndex={0} style={{ overflowX: 'auto' }}><div style={{ minWidth: paper === 'a4' ? 640 : undefined }}><ReceiptDocument model={model} paper={paper} fmt={fmt} /></div></div>
        </div>
      </Panel>
    </div>
  );
}
