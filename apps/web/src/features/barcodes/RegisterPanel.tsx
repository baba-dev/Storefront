import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Banner, Button, useAnnounce, useToast } from '@storefront/ui';
import { ScanInput } from '../../components/scan/ScanInput';
import { useLinkPrompt } from '../../lib/scan/link-store';
import { useScanHandler } from '../../lib/scan/ScanProvider';
import { useCatalogResolver, type CatalogHit } from '../../lib/scan/useCatalogResolver';
import { useSession } from '../../state/session';

/** Register a code: scan or type it, see who owns it, or link it to a product. Unknown codes use the same link sheet as everywhere else. */
export function RegisterPanel({ nameOf, onLinked }: { nameOf(variantId: string): string; onLinked(variantId: string): void }) {
  const { can } = useSession();
  const resolve = useCatalogResolver();
  const navigate = useNavigate();
  const toast = useToast();
  const announce = useAnnounce();
  const [value, setValue] = useState('');
  const [found, setFound] = useState<CatalogHit | null>(null);
  const [linked, setLinked] = useState<string[]>([]);
  const say = (m: string) => { toast.show(m, 'danger'); announce(m, true); };

  const handle = async (code: string) => {
    setFound(null);
    const r = await resolve(code);
    if (r.kind === 'found') { setFound(r.item); announce(`${r.item.product.name} already has this code.`); setValue(''); return; }
    if (r.kind === 'ambiguous') return say('More than one product has this code. Search by name instead.');
    if (r.kind === 'error') return say('Unable to verify the code. Try again or search by name.');
    if (r.offline) return say('You are offline and this code is not in the saved catalog.');
    if (!can('catalog:write')) return say('This code is not in the catalog. Ask a manager to link it.');
    setValue('');
    useLinkPrompt.getState().open({ code, onLinked: (res) => { setLinked((old) => [...old, res.variantId]); onLinked(res.variantId); } });
  };
  useScanHandler({ onScan: (e) => void handle(e.code) });

  return (
    <section className="stack sf-bc-register" aria-label="Code registration">
      <ScanInput label="Register a code" value={value} onChange={setValue} onCommit={(c) => void handle(c)} hint="Scan with a scanner or the camera, or type it and press Enter." />
      {found ? (
        <Banner tone="info" title={`${found.product.name} already has this code`} actions={<Button variant="secondary" onClick={() => navigate(`/products?focus=${encodeURIComponent(found.variant.id)}`)}>Open product</Button>}>
          {found.variant.name !== 'Default' ? `${found.variant.name} · ` : ''}{found.variant.sku}. Nothing to change.
        </Banner>
      ) : null}
      <p aria-live="polite" className="muted"><strong>{linked.length} linked this session</strong></p>
      {linked.length ? <ul>{linked.map((id, i) => <li key={id + i}>{nameOf(id)}</li>)}</ul> : null}
    </section>
  );
}
