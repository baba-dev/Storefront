import { useId, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banner, Button, Dialog, SearchInput, useAnnounce, useToast } from '@storefront/ui';
import { CodeChip } from '../../components/scan/CodeChip';
import { classifyCode } from '../../lib/scan/classify';
import { fuzzySearch } from '../../lib/fuzzy';
import { looksLikeBurst } from '../../lib/scan/wedge';
import type { LinkResult } from '../../lib/scan/link-store';
import { useConnectivity } from '../../state/connectivity';
import { useSession } from '../../state/session';
import { LinkError, findCodeOwner, linkCode, weightedPluSet } from './link';

/** "This code is not in your catalog": pick the product it belongs to, or create a new one. */
export function LinkSheet({ code, onClose, onLinked, onCreate, onReplace }: { code: string; onClose(): void; onLinked(r: LinkResult): void; onCreate(): void; onReplace?(code: string): void }) {
  const stamps = useRef<number[]>([]);
  const listId = useId();
  const optionId = (i: number) => `${listId}-opt-${i}`;
  const { api, can } = useSession();
  const online = useConnectivity((s) => s.browserOnline && s.serviceReachable);
  const qc = useQueryClient();
  const toast = useToast();
  const announce = useAnnounce();
  const products = useQuery({ queryKey: ['products', 'all'], queryFn: () => api.listAllProducts() });
  const plus = useMemo(() => weightedPluSet(products.data ?? []), [products.data]);
  const info = classifyCode(code, { weightedPlus: plus });
  const blocked = !online || !info.canLink;
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = useMemo(() => (products.data ?? []).filter((p) => p.active).flatMap((product) => product.variants.map((variant) => ({
    product, variant, id: variant.id, name: `${product.name} ${variant.name}`, sku: variant.sku, barcode: variant.barcode, barcodeAliases: variant.barcodeAliases,
  }))), [products.data]);
  const results = useMemo(() => {
    if (!q.trim()) return [...items].sort((a, b) => Number(!!a.variant.barcode) - Number(!!b.variant.barcode)).slice(0, 8); // products without a code first
    return fuzzySearch(items, q, 8);
  }, [items, q]);

  if (!can('catalog:write')) return null;

  const link = async (item: (typeof items)[number] | undefined) => {
    if (!item || busy || blocked) return;
    setBusy(true); setError(null);
    try {
      const res = await linkCode(api, code, { ...item.variant, productId: item.product.id }, plus);
      await Promise.all([qc.invalidateQueries({ queryKey: ['products'] }), qc.invalidateQueries({ queryKey: ['catalog'] })]);
      const msg = `Linked to ${item.product.name} as ${res.role === 'main' ? 'main' : 'alternate'} code`;
      toast.show(msg); announce(msg);
      onLinked({ variantId: item.variant.id, role: res.role });
    } catch (e) {
      const err = e instanceof LinkError ? e : new LinkError('FAILED', 'Could not link this code. Try again.');
      const owner = err.code === 'CODE_IN_USE' ? findCodeOwner(code, products.data ?? [], item.variant.id) : null;
      setError(owner ? `Already used by ${owner.productName}.` : err.message);
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} title="Code not in your catalog" dismissible={!busy}
      description="Attach it to the product it belongs to. Shoppers and staff will then find that product by scanning it."
      footer={<><Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>{can('catalog:price') ? <Button disabled={busy || blocked} onClick={onCreate}>Create new product with this code</Button> : null}</>}>
      <div className="stack">
        <div className="row" style={{ alignItems: 'center', gap: 12, flexWrap: 'wrap' }}><strong className="mono" style={{ fontSize: 18 }}>{code}</strong><CodeChip info={info} /></div>
        {!online ? <Banner tone="warn" title="Linking needs a connection">Reconnect to attach this code. Your sale or work is not affected.</Banner> : null}
        {online && !info.canLink ? <Banner tone="danger" title={info.label}>{info.message}</Banner> : null}
        {error ? <Banner tone="danger" title="Could not link">{error}</Banner> : null}
        <SearchInput icon={<Search size={18} aria-hidden />} role="combobox" aria-expanded aria-controls={listId} aria-autocomplete="list" aria-activedescendant={results[active] ? optionId(active) : undefined}
          aria-label="Find a product" placeholder="Find a product by name, SKU or barcode" value={q} disabled={blocked || busy} autoFocus data-autofocus
          onChange={(e) => { setQ(e.target.value); setActive(0); }}
          onKeyDown={(e) => {
            if (e.key.length === 1) { const now = performance.now(); stamps.current = [...stamps.current.filter((t) => now - t < 400), now]; }
            // A scanner types into the focused box: that burst is the NEXT code to link, not a search.
            if (e.key === 'Enter' && onReplace && looksLikeBurst(stamps.current)) {
              e.preventDefault(); const scanned = q.trim() || e.currentTarget.value.trim(); stamps.current = []; setQ(''); onReplace(scanned); return;
            }
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === 'Enter') { e.preventDefault(); void link(results[active]); }
          }} />
        <ul id={listId} role="listbox" aria-label="Matching products" className="stack" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {results.map((it, i) => (
            <li key={it.variant.id} id={optionId(i)} role="option" aria-selected={i === active} aria-disabled={blocked || busy || undefined}
              className="sf-btn sf-btn-ghost sf-link-option" style={{ width: '100%', justifyContent: 'space-between', minHeight: 44, textAlign: 'left', cursor: blocked || busy ? 'default' : 'pointer', background: i === active ? 'var(--surface-soft)' : undefined }}
              onMouseEnter={() => setActive(i)} onClick={() => void link(it)}>
              <span>{it.product.name} — {it.variant.name}<small className="muted mono"> {it.variant.sku}</small></span>
              <small className="muted mono">{it.variant.barcode || 'no code yet'}</small>
            </li>
          ))}
        </ul>
        {products.isLoading ? <p className="muted" role="status">Loading products…</p> : null}
        {results.length === 0 && !products.isLoading ? <p className="muted">No matching products.</p> : null}
      </div>
    </Dialog>
  );
}
