import { useState } from 'react';
import { Banner, Button, Field, Textarea } from '@storefront/ui';
import type { Api, Organization, Store } from '../../../api';
import { StorefrontApiError } from '../../../lib/api';
import { describeError } from '../../../lib/errors';
import { resizeLogo } from '../../../lib/receipt/logo';
import { ReceiptDesignerView } from '../../merchant/ReceiptDesigner';
import { WhereToChange } from '../WhereToChange';
import { useStepRun } from './useStepRun';

const NO_STORAGE = "Logo uploads aren't available on this server yet. You can add one later in Settings → Receipts.";

/** Optional step: store address, contact details, logo, header/footer and a live preview. */
export function ReceiptsStep({ api, organization, stores, onFinish, onChanged, resize = resizeLogo }: {
  api: Api; organization: Organization; stores: Store[]; onFinish: () => void; onChanged?: () => Promise<void> | void; resize?: (file: File) => Promise<File>;
}) {
  const store = stores[0];
  const [address, setAddress] = useState(store?.address ?? '');
  const addr = useStepRun();
  const tpl = useStepRun();
  const [saved, setSaved] = useState<string | null>(null);

  return (
    <div className="stack">
      <div><div className="eyebrow">Optional</div><h2>Make your receipts yours</h2><p className="muted">Address, contact details and a logo appear on every receipt. Skip anything you don't have yet.</p></div>
      {store ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void addr.run(async () => { await api.updateStore(store.id, { address: address.trim() }); }, () => { setSaved('Address saved.'); void onChanged?.(); }); }}>
          {addr.error ? <Banner tone="danger" title={addr.error.title}>{addr.error.message}</Banner> : null}
          <Field label="Store address" hint="Printed at the top of receipts."><Textarea value={address} onChange={(e) => setAddress(e.target.value)} style={{ minHeight: 72 }} /></Field>
          <div className="row"><Button type="submit" variant="secondary" loading={addr.busy} disabled={address.trim() === (store.address ?? '')}>Save address</Button></div>
        </form>
      ) : null}
      {saved ? <p className="muted" role="status" aria-live="polite">{saved}</p> : null}
      <ReceiptDesignerView
        organization={organization} stores={stores} busy={tpl.busy} error={tpl.error?.message ?? null}
        onUploadLogo={async (file) => {
          try { return await api.uploadLogo(await resize(file)); }
          catch (e) { throw e instanceof StorefrontApiError && e.code === 'STORAGE_UNAVAILABLE' ? new Error(NO_STORAGE) : new Error(describeError(e).message); }
        }}
        onSave={({ template, logoUrl }) => tpl.run(async () => { await api.updateOrganization({ receiptTemplate: template, logoUrl }); }, () => { setSaved('Receipt template saved.'); void onChanged?.(); })}
        onSaveStore={(id, patch) => addr.run(async () => { await api.updateStore(id, patch); }, () => { setSaved('Store contact details saved.'); void onChanged?.(); })}
      />
      <div className="row"><Button onClick={onFinish}>Finish</Button></div>
      <WhereToChange items={[{ tab: 'receipt', label: 'Settings → Receipts' }, { tab: 'stores', label: 'Settings → Stores & registers' }]} />
    </div>
  );
}
