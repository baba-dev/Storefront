import { useState } from 'react';
import { Banner, Button, Field, Input } from '@storefront/ui';
import type { Api } from '../../../api';
import { parseMajor } from '../../../lib/money';
import { CatalogImportBody, useCatalogImport } from '../../merchant/CatalogImport';
import { WhereToChange } from '../WhereToChange';
import { useStepRun } from './useStepRun';

const SAMPLE_CSV = 'name,sku,barcode,price\nCanvas tote,TOTE-1,8900000000011,12.99\nCeramic mug,MUG-1,8900000000028,8.50\n';
const generatedSku = () => 'SKU-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => (b % 36).toString(36)).join('').toUpperCase();

type Props = { api: Api; currency: string; locale: string; storeId: string; hasProducts: boolean; onDone: () => void; onBack: () => void; onChanged?: () => void };

/** Step 3: add one product by hand, import a spreadsheet, or skip. Nothing is created without the owner's action. */
export function ProductsStep({ api, currency, locale, storeId, hasProducts, onDone, onBack, onChanged }: Props) {
  const [mode, setMode] = useState<'one' | 'import'>('one');
  const [added, setAdded] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [barcode, setBarcode] = useState('');
  const { busy, error, run } = useStepRun();
  const priceMinor = parseMajor(price, currency, locale);
  const priceOk = priceMinor !== null && priceMinor > 0;
  const have = hasProducts || added.length > 0;

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (!priceOk || !name.trim()) return;
    const label = name.trim();
    void run(async () => {
      await api.createProduct({ name: label, variants: [{ name: label, sku: generatedSku(), barcode: barcode.trim() || null, priceMinor: priceMinor!, currency, trackStock: false }] });
    }, () => { setAdded((a) => [...a, label]); setName(''); setPrice(''); setBarcode(''); onChanged?.(); });
  };

  return (
    <div className="stack">
      <div><div className="eyebrow">Step 3 of 4</div><h2>What do you sell?</h2><p className="muted">Add one product to see it on the register, or bring your whole catalog.</p></div>
      <div className="ob-choice" role="group" aria-label="How to add products">
        <button type="button" className="ob-tile" aria-pressed={mode === 'one'} onClick={() => setMode('one')}><strong>Add one product</strong><span className="muted">Name, price, optional barcode</span></button>
        <button type="button" className="ob-tile" aria-pressed={mode === 'import'} onClick={() => setMode('import')}><strong>Import a spreadsheet</strong><span className="muted">Excel, CSV or WooCommerce export</span></button>
      </div>
      {mode === 'one' ? (
        <form className="stack" onSubmit={add}>
          {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          {added.length ? <Banner tone="success" title={`Added ${added[added.length - 1]}.`}>It's on your register. Add another or continue.</Banner> : null}
          <Field label="Product name" required><Input value={name} onChange={(e) => setName(e.target.value)} data-autofocus /></Field>
          <Field label={`Price (${currency})`} error={price && !priceOk ? 'Enter a price greater than 0' : undefined} required><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          <Field label="Barcode (optional)" hint="Scan it with a scanner or camera later if you don't have it now."><Input value={barcode} onChange={(e) => setBarcode(e.target.value)} /></Field>
          <div className="row"><Button type="submit" variant={have ? 'secondary' : 'primary'} loading={busy} disabled={!name.trim() || !priceOk}>Add product</Button></div>
        </form>
      ) : <ImportPane storeId={storeId} onImported={() => { onChanged?.(); onDone(); }} />}
      <div className="row">
        <Button variant="secondary" type="button" onClick={onBack}>Back</Button>
        {have ? <Button type="button" onClick={onDone}>Continue</Button> : <Button variant="ghost" type="button" onClick={onDone}>Skip for now</Button>}
      </div>
      <WhereToChange items={[{ to: '/products', label: 'Products' }]} note="Add, import or edit products there anytime." />
    </div>
  );
}

function ImportPane({ storeId, onImported }: { storeId: string; onImported: () => void }) {
  const imp = useCatalogImport({ defaultStoreId: storeId });
  return (
    <div className="stack">
      <CatalogImportBody compact state={imp} sampleCsv={SAMPLE_CSV} />
      <div className="row">
        {!imp.preview ? (
          <Button loading={imp.busy} disabled={!imp.hasSource} onClick={() => void imp.runPreview()}>Preview import</Button>
        ) : (
          <Button loading={imp.busy} disabled={!imp.readyToCommit} onClick={() => void (async () => { if (await imp.runCommit()) onImported(); })()}>Import {imp.preview.validCount} products</Button>
        )}
      </div>
    </div>
  );
}
