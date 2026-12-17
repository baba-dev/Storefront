import { useQuery, useQueryClient } from '@tanstack/react-query';
import {useEffect,useState} from 'react';
import { StorefrontApiError } from '../../lib/api';
import { readCatalogCache, replaceCatalogCache, type CatalogCacheRecord, type Scope } from '../../lib/offline-db';
import { streamCatalogPages, type CatalogSnapshot } from './catalog-loader';
import type { Api, Organization, Product } from '../../api';
import { useSession } from '../../state/session';

export type Sellable = {
  imageUrl?: string | null; variantId: string; productId: string; productName: string; variantName: string; name: string; sku: string; barcode: string | null; barcodeAliases?: string[];
  priceMinor: number; taxRateBps: number; taxMode?:'exclusive'|'inclusive'; categoryId: string | null; trackStock: boolean; allowBackorder: boolean;
  trackingMode?:'none'|'serial';batchTracking?:boolean;measurementMode?:'unit'|'weighted';quantityScale?:number;priceBasisQuantity?:number;quantityStep?:number;unit?:string;selectedQuantity?:number;serialItemId?:string;serialNumber?:string;
};
export type CatalogResult = { items: Sellable[]; fromCache: boolean; cachedAt: number | null; complete: boolean; loadError: string | null };

export function flattenProducts(products: Product[], org: Organization | null): Sellable[] {
  const out: Sellable[] = [];
  for (const p of products) {
    if (!p.active) continue;
    for (const v of p.variants) {
      out.push({
        imageUrl: p.imageUrl, variantId: v.id, productId: p.id, productName: p.name, variantName: v.name, name: p.variants.length > 1 || (v.name && v.name !== 'Default') ? `${p.name} — ${v.name}` : p.name,
        sku: v.sku, barcode: v.barcode ?? null, barcodeAliases:v.barcodeAliases??[], priceMinor: v.priceMinor, taxRateBps: v.taxRateBps ?? org?.defaultTaxRateBps ?? 0, taxMode:v.taxMode??'exclusive', categoryId: p.categoryId ?? null,
        trackStock: v.trackStock, allowBackorder: !!v.allowBackorder,
        trackingMode:v.trackingMode??'none',batchTracking:v.batchTracking,measurementMode:v.measurementMode,quantityScale:v.quantityScale,priceBasisQuantity:v.priceBasisQuantity,quantityStep:v.quantityStep,unit:v.unit,selectedQuantity:v.selectedQuantity,serialItemId:v.selectedSerialItem?.id,serialNumber:v.selectedSerialItem?.identifier,
      });
    }
  }
  return out;
}

function cacheRowToSellable(r: CatalogCacheRecord): Sellable {
  return {
    imageUrl: r.imageUrl, variantId: r.variantId, productId: r.variantId, productName: r.productName ?? r.name, variantName: r.variantName ?? '', name: r.name, sku: r.sku ?? '', barcode: r.barcode ?? null, barcodeAliases:r.barcodeAliases??[],
    priceMinor: r.priceMinor, taxRateBps: r.taxRateBps ?? 0, taxMode:r.taxMode??'exclusive', categoryId: r.categoryId ?? null, trackStock: r.trackStock ?? true, allowBackorder: false,trackingMode:r.trackingMode??'none',batchTracking:r.batchTracking,measurementMode:r.measurementMode,quantityScale:r.quantityScale,priceBasisQuantity:r.priceBasisQuantity,quantityStep:r.quantityStep,unit:r.unit,
  };
}

function toCacheRows(items: Sellable[], org: Organization | null) {
  return items.map((i) => ({
    imageUrl: i.imageUrl, variantId: i.variantId, name: i.name, barcode: i.barcode ?? undefined, barcodeAliases:i.barcodeAliases??[], priceMinor: i.priceMinor, currency: org?.currency ?? '', sku: i.sku, productName: i.productName,
    variantName: i.variantName, categoryId: i.categoryId, taxRateBps: i.taxRateBps, taxMode: i.taxMode ?? 'exclusive', trackStock: i.trackStock,trackingMode:i.trackingMode,batchTracking:i.batchTracking,measurementMode:i.measurementMode,quantityScale:i.quantityScale,priceBasisQuantity:i.priceBasisQuantity,quantityStep:i.quantityStep,unit:i.unit,
  }));
}

const loadTokens = new Map<string, number>();
const activeLoads = new Set<string>();
/** True while a background catalog load for this scope key is still running. */
export function isCatalogLoading(scopeKey: string): boolean { return activeLoads.has(scopeKey); }

type BackgroundLoad = {
  scopeKey: string; isCurrent: () => boolean; stream: AsyncGenerator<CatalogSnapshot>;
  publish: (result: CatalogResult) => void; persist: (items: Sellable[]) => Promise<void>;
  readFallback: () => Promise<Sellable[]>; toItems: (products: Product[]) => Sellable[];
  /** Rows already on screen (the first page); kept if the next page fails before any snapshot arrives. */ initialItems?: Sellable[];
  /** Called once when this load, still the newest for its scope, has finished (complete or failed). */ onSettled?: () => void;
};

/**
 * Drains the remaining catalog pages, publishing a growing snapshot after each one. The offline cache is
 * written once, after the last page only. Only the newest load for a scope key may publish or persist.
 */
export async function startBackgroundLoad(load: BackgroundLoad): Promise<void> {
  const token = (loadTokens.get(load.scopeKey) ?? 0) + 1;
  loadTokens.set(load.scopeKey, token);
  activeLoads.add(load.scopeKey);
  const live = () => loadTokens.get(load.scopeKey) === token && load.isCurrent();
  let loaded: Sellable[] = load.initialItems ?? [];
  try {
    for await (const snap of load.stream) {
      if (!live()) return;
      loaded = load.toItems(snap.products);
      load.publish({ items: loaded, fromCache: false, cachedAt: null, complete: snap.done, loadError: null });
      if (snap.done) { try { await load.persist(loaded); } catch { /* the cache is best-effort; the loaded catalog is still complete */ } }
    }
  } catch (error) {
    if (!live()) return;
    const cached = await load.readFallback().catch((): Sellable[] => []);
    if (!live()) return;
    const have = new Set(loaded.map((i) => i.variantId));
    const extra = cached.filter((i) => !have.has(i.variantId));
    load.publish({
      items: [...loaded, ...extra], fromCache: extra.length > 0, cachedAt: null, complete: false,
      loadError: error instanceof Error ? error.message : 'The rest of the catalog could not be loaded.',
    });
  } finally {
    if (loadTokens.get(load.scopeKey) === token) { activeLoads.delete(load.scopeKey); load.onSettled?.(); }
  }
}

const scopeKeyOfCatalog = (scope: Scope) => `${scope.accountId}:${scope.organizationId}:${scope.storeId}`;

const dirtyScopes = new Set<string>();

/**
 * Loads the register catalog. First load: resolves after page one and fills the rest in the background.
 * Refetch over a complete catalog: loads every page first, so the grid never shrinks to page one.
 * A refetch (focus, invalidation) that arrives mid-load is remembered and re-run when that load ends.
 */
export async function loadCatalog(api: Api, scope: Scope, org: Organization | null, publish: (r: CatalogResult) => void, inFlight: () => CatalogResult | undefined, invalidate: () => void): Promise<CatalogResult> {
  const scopeKey = scopeKeyOfCatalog(scope);
  if (isCatalogLoading(scopeKey)) { const current = inFlight(); if (current) { dirtyScopes.add(scopeKey); return current; } }
  const prior = inFlight();
  const stream = streamCatalogPages(async (cursor) => {
    const page = await api.posBootstrap(scope.storeId, { cursor, limit: 100 });
    return { products: page.products, nextCursor: page.nextCursor };
  });
  const toItems = (products: Product[]) => flattenProducts(products, org);
  const persist = (items: Sellable[]) => replaceCatalogCache(scope, toCacheRows(items, org));
  try {
    if (prior?.complete) {
      let last: CatalogSnapshot | undefined;
      for await (const snap of stream) last = snap;
      const fresh = toItems(last!.products);
      try { await persist(fresh); } catch { /* best-effort cache */ }
      return { items: fresh, fromCache: false, cachedAt: null, complete: true, loadError: null };
    }
    const first = (await stream.next()).value as CatalogSnapshot;
    const items = toItems(first.products);
    if (first.done) {
      try { await persist(items); } catch { /* best-effort cache */ }
      return { items, fromCache: false, cachedAt: null, complete: true, loadError: null };
    }
    void startBackgroundLoad({
      scopeKey, isCurrent: () => true, stream, publish, persist, toItems, initialItems: items,
      onSettled: () => { if (dirtyScopes.delete(scopeKey)) invalidate(); },
      readFallback: async () => (await readCatalogCache(scope)).rows.map(cacheRowToSellable),
    });
    return { items, fromCache: false, cachedAt: null, complete: false, loadError: null };
  } catch (error) {
    const recoverable = error instanceof StorefrontApiError && (error.status === 0 || error.status >= 500);
    if (!recoverable) throw error;
    const { rows, updatedAt } = await readCatalogCache(scope);
    if (rows.length === 0) throw error;
    return { fromCache: true, cachedAt: updatedAt, items: rows.map(cacheRowToSellable), complete: true, loadError: null };
  }
}

export function useCatalog(scope: Scope | null) {
  const { api, me } = useSession();
  const queryClient = useQueryClient();
  const queryKey = ['catalog', scope?.accountId, scope?.organizationId, scope?.storeId];
  return useQuery({
    queryKey,
    enabled: !!scope,
    queryFn: () => loadCatalog(api, scope!, me?.organization ?? null, (r) => { queryClient.setQueryData(queryKey, r); }, () => queryClient.getQueryData<CatalogResult>(queryKey), () => { void queryClient.invalidateQueries({ queryKey }); }),
    staleTime: 60_000,
  });
}

export function useStock(storeId: string | null) {
  const { api } = useSession();
  return useQuery({
    queryKey: ['inventory', storeId], enabled: !!storeId, staleTime: 15_000, refetchOnMount: 'always', retry: false,
    queryFn: async () => new Map((await api.listInventory(storeId!)).map((i) => [i.variantId, i.onHand] as const)),
  });
}

/** Live search is independently scoped and debounced. It never replaces the complete offline cache. */
export function useRemoteCatalog(scope:Scope|null,search:string,category:string|null,enabled:boolean){
 const {api,me}=useSession();const [term,setTerm]=useState(search.trim());
 useEffect(()=>{const timer=window.setTimeout(()=>setTerm(search.trim()),180);return()=>window.clearTimeout(timer);},[search]);
 return useQuery({queryKey:['register-catalog-search',scope?.accountId,scope?.organizationId,scope?.storeId,term,category],enabled:!!scope&&enabled&&term.length>=2&&term===search.trim(),retry:false,staleTime:15000,queryFn:async()=>flattenProducts((await api.posBootstrap(scope!.storeId,{search:term,categoryId:category??undefined,limit:100})).products,me?.organization??null)});
}
