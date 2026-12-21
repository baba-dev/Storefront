import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Printer, Sparkles, X } from 'lucide-react';
import { Button, ConfirmDialog, IconButton, useAnnounce, useToast } from '@storefront/ui';
import type { Product } from '../../api';
import { BarcodeSvg } from '../../components/BarcodeSvg';
import { CodeChip } from '../../components/scan/CodeChip';
import { ScanInput } from '../../components/scan/ScanInput';
import { describeError } from '../../lib/errors';
import { classifyCode } from '../../lib/scan/classify';
import { normaliseScan } from '../../lib/scan/normalise';
import { generateStoreCode } from '../../lib/scan/store-code';
import { useSession } from '../../state/session';
import { findCodeOwner, weightedPluSet } from '../barcodes/link';

const NORMALISE_MESSAGE = { 'too-long': 'Barcodes can be up to 80 characters.', 'non-ascii': 'Use letters, digits and common symbols only.', empty: '' } as const;

/** Why this code cannot be saved on a variant (null when fine or empty). Pure so the product form can block saving with it. */
export function barcodeBlock(code: string, products: readonly Product[], selfVariantId?: string, savedCode?: string | null): string | null {
  if (!code.trim()) return null;
  // A code the variant already has saved keeps working: a weighed item may later be given a matching PLU, and that must not block editing this product.
  if (savedCode && code.trim() === savedCode.trim()) return null;
  const n = normaliseScan(code);
  if (!n.ok) return NORMALISE_MESSAGE[n.reason] || null;
  const info = classifyCode(n.code, { weightedPlus: weightedPluSet(products) });
  if (info.severity === 'error') return info.message;
  const owner = findCodeOwner(n.code, products, selfVariantId);
  return owner ? `Already used by ${owner.productName}` : null;
}

/** Alternate codes as the server has them now (the open form's snapshot goes stale after add, remove or upgrade). */
export function aliasesFor(products: readonly Product[], variantId: string | undefined, fallback: string[]): string[] {
  if (!variantId) return fallback;
  for (const p of products) { const v = p.variants.find((x) => x.id === variantId); if (v) return v.barcodeAliases ?? []; }
  return fallback;
}

/** What a scan does to the product form's barcode: fill it when empty, never replace a different code (saving would unlink the old one). */
export function formScanOutcome(current: string, scanned: string): 'set' | 'same' | 'keep' {
  const have = current.trim();
  if (!have) return 'set';
  return have === scanned.trim() ? 'same' : 'keep';
}

export function VariantBarcodeField({ variantId, value, onChange, aliases, readOnly, canWrite, products, onAliasesChanged }: {
  variantId?: string; value: string; onChange(v: string): void; aliases: string[]; readOnly: boolean; canWrite: boolean;
  products: Product[]; onAliasesChanged(): void;
}) {
  const { api } = useSession();
  const toast = useToast();
  const announce = useAnnounce();
  const [debounced, setDebounced] = useState(value);
  const [busy, setBusy] = useState(false);
  const [alt, setAlt] = useState('');
  const [altError, setAltError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    if (!value) { setDebounced(''); return; }
    const t = window.setTimeout(() => setDebounced(value), 300);
    return () => window.clearTimeout(t);
  }, [value]);

  const weighted = useMemo(() => weightedPluSet(products), [products]);
  const trimmed = value.trim();
  const info = trimmed ? classifyCode(trimmed, { weightedPlus: weighted }) : null;
  const problem = barcodeBlock(debounced, products, variantId);
  const writable = canWrite && !readOnly;
  const canEncode = !!trimmed && !!info && info.severity !== 'error' && !barcodeBlock(trimmed, products, variantId);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); } catch (e) { toast.show(describeError(e).message, 'danger'); } finally { setBusy(false); }
  };
  const generate = () => run(async () => {
    if (variantId) {
      const { barcode } = await api.generateVariantBarcode(variantId);
      onChange(barcode); onAliasesChanged(); announce(`Store code ${barcode} created.`);
      return;
    }
    let code = generateStoreCode();
    if (findCodeOwner(code, products)) code = generateStoreCode(); // collision odds are negligible; regenerate once
    onChange(code); announce(`Store code ${code} created. It is saved with the product.`);
  });
  const upgrade = () => run(async () => {
    if (!variantId) return;
    const old = trimmed;
    const next = generateStoreCode();
    // Old code first as an alternate, so a failure after this step leaves both codes scanning to this variant.
    await api.addVariantBarcodeAlias(variantId, old, 'auto');
    await api.updateVariant(variantId, { barcode: next });
    onChange(next); onAliasesChanged();
    toast.show(`Upgraded. ${old} still scans as an alternate code.`);
  });
  const addAlternate = (raw: string) => {
    const n = normaliseScan(raw);
    if (!variantId) return;
    if (!n.ok) { setAltError(NORMALISE_MESSAGE[n.reason] || null); return; }
    const block = barcodeBlock(n.code, products, variantId);
    if (block) { setAltError(block); return; }
    if (n.code === trimmed) { setAltError('This is already the main code.'); return; }
    setAltError(null);
    void run(async () => { await api.addVariantBarcodeAlias(variantId, n.code, 'auto'); setAlt(''); onAliasesChanged(); announce(`Alternate code ${n.code} added.`); });
  };
  const removeAlternate = () => {
    const code = removing;
    if (!code || !variantId) return;
    void run(async () => { await api.removeVariantBarcodeAlias(variantId, code); setRemoving(null); onAliasesChanged(); toast.show('Alternate code removed. Refresh other registers before resuming sales.'); });
  };

  return (
    <div className="stack" style={{ gridColumn: '1 / -1', gap: 12 }}>
      <ScanInput label="Barcode" value={value} onChange={onChange} disabled={readOnly} error={problem} />
      <div className="row">
        {info ? <CodeChip info={info} /> : null}
        {writable && !trimmed ? <Button type="button" size="sm" variant="secondary" loading={busy} icon={<Sparkles size={16} aria-hidden />} onClick={() => void generate()}>Generate store code</Button> : null}
        {writable && variantId && info?.kind === 'legacy-store' ? <Button type="button" size="sm" variant="secondary" loading={busy} onClick={() => void upgrade()}>Upgrade to store code</Button> : null}
        {variantId && trimmed ? <Link className="sf-btn sf-btn-ghost sf-btn-sm" to="/labels" state={{ variantIds: [variantId] }}><Printer size={16} aria-hidden /> Print label</Link> : null}
      </div>
      {canEncode ? <div className="sf-l2-preview" role="group" aria-label="Label preview"><BarcodeSvg value={trimmed} symbology="auto" height={40} /></div> : null}
      {variantId ? (
        <div className="stack" style={{ gap: 8 }}>
          {aliases.length ? <ul className="row" style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Alternate codes">
            {aliases.map((code) => <li key={code} className="row" style={{ gap: 4 }}><span className="mono">{code}</span>
              {writable ? <IconButton label={`Remove alternate ${code}`} onClick={() => setRemoving(code)}><X size={16} aria-hidden /></IconButton> : null}</li>)}
          </ul> : null}
          {writable ? <div className="row" style={{ alignItems: 'flex-end' }}>
            <ScanInput label="Add alternate code" value={alt} onChange={(v) => { setAlt(v); setAltError(null); }} onCommit={addAlternate} error={altError} hint="Another barcode that should ring up this same item." />
            <Button type="button" variant="secondary" loading={busy} disabled={!alt.trim()} onClick={() => addAlternate(alt)}>Add alternate</Button>
          </div> : null}
        </div>
      ) : null}
      <ConfirmDialog open={removing !== null} title="Remove alternate code?" message={`${removing ?? ''} will stop ringing up this item.`} confirmLabel="Remove" busy={busy} onConfirm={removeAlternate} onCancel={() => setRemoving(null)} />
    </div>
  );
}
