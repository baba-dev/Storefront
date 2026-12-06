import { useQuery } from '@tanstack/react-query';
import {useEffect,useState} from 'react';
import { StorefrontApiError } from '../../lib/api';
import { readCatalogCache, replaceCatalogCache, type Scope } from '../../lib/offline-db';
import type { Api, Organization, Product } from '../../api';
import { useSession } from '../../state/session';

export type Sellable = {
  imageUrl?: string | null; variantId: string; productId: string; productName: string; variantName: string; name: string; sku: string; barcode: string | null; barcodeAliases?: string[];
  priceMinor: number; taxRateBps: number; taxMode?:'exclusive'|'inclusive'; categoryId: string | null; trackStock: boolean; allowBackorder: boolean;
  trackingMode?:'none'|'serial';batchTracking?:boolean;measurementMode?:'unit'|'weighted';quantityScale?:number;priceBasisQuantity?:number;quantityStep?:number;unit?:string;selectedQuantity?:number;serialItemId?:string;serialNumber?:string;
};
export type CatalogResult = { items: Sellable[]; fromCache: boolean; cachedAt: number | null };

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

async function loadCatalog(api: Api, scope: Scope, org: Organization | null): Promise<CatalogResult> {
  try {
    // Assemble the complete offline catalog from bounded pages. Never replace a complete cache with a partial page.
    const byProduct=new Map<string,Product>(),seen=new Set<string>();
    let cursor:string|undefined;
    do{
      const page=await api.posBootstrap(scope.storeId,{cursor,limit:100});
      for(const p of page.products){const prior=byProduct.get(p.id);if(prior){const ids=new Set(prior.variants.map(v=>v.id));prior.variants.push(...p.variants.filter(v=>!ids.has(v.id)));}else byProduct.set(p.id,{...p,variants:[...p.variants]});}
      cursor=page.nextCursor??undefined;
      if(cursor){if(seen.has(cursor)||seen.size>=5000)throw new StorefrontApiError('CATALOG_PAGINATION_FAILED','The catalog could not be loaded completely. Retry before selling.',503);seen.add(cursor);}
    }while(cursor);
    const items = flattenProducts([...byProduct.values()].sort((a,b)=>a.name.localeCompare(b.name)), org);
    await replaceCatalogCache(scope, items.map((i) => ({
      imageUrl: i.imageUrl, variantId: i.variantId, name: i.name, barcode: i.barcode ?? undefined, barcodeAliases:i.barcodeAliases??[], priceMinor: i.priceMinor, currency: org?.currency ?? '', sku: i.sku, productName: i.productName,
      variantName: i.variantName, categoryId: i.categoryId, taxRateBps: i.taxRateBps, taxMode: i.taxMode ?? 'exclusive', trackStock: i.trackStock,trackingMode:i.trackingMode,batchTracking:i.batchTracking,measurementMode:i.measurementMode,quantityScale:i.quantityScale,priceBasisQuantity:i.priceBasisQuantity,quantityStep:i.quantityStep,unit:i.unit,
    })));
    return { items, fromCache: false, cachedAt: null };
  } catch (error) {
    const recoverable = error instanceof StorefrontApiError && (error.status === 0 || error.status >= 500);
    if (!recoverable) throw error;
    const { rows, updatedAt } = await readCatalogCache(scope);
    if (rows.length === 0) throw error;
    return {
      fromCache: true, cachedAt: updatedAt,
      items: rows.map((r) => ({
        imageUrl: r.imageUrl, variantId: r.variantId, productId: r.variantId, productName: r.productName ?? r.name, variantName: r.variantName ?? '', name: r.name, sku: r.sku ?? '', barcode: r.barcode ?? null, barcodeAliases:r.barcodeAliases??[],
        priceMinor: r.priceMinor, taxRateBps: r.taxRateBps ?? 0, taxMode:r.taxMode??'exclusive', categoryId: r.categoryId ?? null, trackStock: r.trackStock ?? true, allowBackorder: false,trackingMode:r.trackingMode??'none',batchTracking:r.batchTracking,measurementMode:r.measurementMode,quantityScale:r.quantityScale,priceBasisQuantity:r.priceBasisQuantity,quantityStep:r.quantityStep,unit:r.unit,
      })),
    };
  }
}

export function useCatalog(scope: Scope | null) {
  const { api, me } = useSession();
  return useQuery({
    queryKey: ['catalog', scope?.accountId, scope?.organizationId, scope?.storeId],
    enabled: !!scope,
    queryFn: () => loadCatalog(api, scope!, me?.organization ?? null),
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
