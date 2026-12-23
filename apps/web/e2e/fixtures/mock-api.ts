import type { Page, Route } from '@playwright/test';
import {scanCodeKey,generateInternalEan13} from '@storefront/domain';
import { derivePasswordKey } from '../../src/lib/passwordKdf';

/**
 * TEST-ONLY stand-in for the PR-A API, installed with page.route(). It enforces the documented contract rules the
 * UI depends on (session, CSRF, idempotency, server-computed totals) so E2E can exercise the REAL live client.
 * It is never shipped in the app bundle.
 */
export const CSRF = 'csrf-test-token';
type Variant = { id: string; productId: string; name: string; sku: string; barcode: string; barcodeAliases?: string[]; priceMinor: number; currency: string; taxRateBps: number; trackStock: boolean };
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const GOOD_TOKEN = 'g'.repeat(40);
export type MockOptions = { noStorage?: boolean; twoStores?: boolean; unverified?: boolean; plan?: { stores: number; registers: number; products: number };
  user?: { id: string; email: string; password: string; name: string }; status501?: boolean; hasOrg?: boolean; /** With `hasOrg`: skip the seeded mug so the business is brand new (what a fresh sign-up produces). */ noProducts?: boolean; /** Registered business with no store yet (what real sign-up produces before onboarding). */ orgOnly?: boolean;
  /** Extra catalog products (named `Bulk item 0001…`, barcode `2000000000NNN`) seeded after the default mug. */ extraProducts?: number;
  /** When set, unfiltered paged `/pos/bootstrap` honors `limit`/`cursor` with this page size. */ bootstrapPageSize?: number;
  /** Delay applied to every bootstrap page after the first. */ bootstrapPageDelayMs?: number;
  /** Pages at or after this index (0-based) answer 503. */ bootstrapFailAfterPages?: number };
export function createMockApi(opts: MockOptions = {}) {
  const user = opts.user ?? { id: u(900), email: 'owner@example.test', password: 'correct horse battery', name: 'Olive Owner' };
  const s = {
    loggedIn: false,
    org: opts.hasOrg || opts.orgOnly ? { id: u(1), name: 'Mock Shop', currency: 'USD', locale: 'en-US', defaultTaxRateBps: 1000 } : null as null | Record<string, unknown>,
    stores: opts.hasOrg ? [{ id: u(10), name: 'Main', active: true }, ...(opts.twoStores ? [{ id: u(11), name: 'Annex', active: true }] : [])] : [] as { id: string; name: string; active: boolean; address?: string }[],
    registers: opts.hasOrg ? [{ id: u(20), storeId: u(10), name: 'Till 1', active: true }] : [] as { id: string; storeId: string; name: string; active: boolean }[],
    products: [] as { id: string; name: string; categoryId: null; active: boolean; variants: Variant[] }[],
    sessions: [] as { id: string; registerId: string; storeId: string; openedAt: string; closedAt?: string; openingCashMinor: number; [k: string]: unknown }[],
    orders: [] as Record<string, unknown>[],
    idem: new Map<string, { hash: string; orderId: string }>(),
    stock: new Map<string, number>(),
    importJobs: new Map<string,{id:string;manifest:string;hashes:string[];receipts:Map<number,unknown>;createdAt:number;}>(),
    requests: [] as { method: string; path: string; headers: Record<string, string>; body: unknown }[],
    media: new Map<string, { contentType: string; bytes: number }>(), mediaUploads: [] as { contentType: string; size: number }[],
    suppliers: [] as Record<string, any>[], pos: [] as Record<string, any>[], receipts: new Map<string, string>(), dropNextReceiveResponse: false,
    transfers: [] as Record<string, any>[], cashMovements: [] as { id: string; sessionId: string; amountMinor: number; reason: string }[],
    cashKeys: new Map<string, {hash:string;receipt:{id:string;amountMinor:number;reason:string}}>(),
    closeKeys: new Map<string,{key:string;hash:string;closedAt:number;closingCashMinor:number}>(),
    dropNextCashMovementResponse:false,dropNextCloseResponse:false,
    checkoutCalls: 0, dropNextCheckoutResponse: false, seq: 100,
    bootstrapFailAfterPages: opts.bootstrapFailAfterPages as number | undefined,
  };
  if (opts.hasOrg && !opts.noProducts) addProduct('Mock mug', 'MUG-1', '4006381333931', 1000);
  if (opts.hasOrg) for (let i = 1; i <= (opts.extraProducts ?? 0); i++) { const n = String(i).padStart(4, '0'); addProduct(`Bulk item ${n}`, `BULK-${n}`, `2000000000${String(i).padStart(3, '0')}`, 500); }

  function addProduct(name: string, sku: string, barcode: string, priceMinor: number) {
    const pid = u(500 + s.products.length); const vid = u(600 + s.products.length);
    s.products.push({ id: pid, name, categoryId: null, active: true, variants: [{ id: vid, productId: pid, name: 'Default', sku, barcode, priceMinor, currency: 'USD', taxRateBps: 1000, trackStock: true }] });
    s.stock.set(vid, 20);
  }
  const me = () => ({ data: { user: { id: user.id, email: user.email, name: user.name, emailVerified: !opts.unverified }, organization: s.org, role: 'owner', stores: s.stores, csrfToken: CSRF } });
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const err = (route: Route, status: number, code: string, message: string, details: unknown[] = []) => json(route, status, { error: { code, message, details } });

  async function handle(route: Route) {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1', '');
    const method = req.method();
    let body: any = null; try { body = req.postDataJSON(); } catch { /* none */ }
    s.requests.push({ method, path, headers: req.headers(), body });

    if (opts.status501) return err(route, 501, 'NOT_IMPLEMENTED', 'Not implemented');
    if (method === 'POST' && path === '/auth/login') {
      if (body?.email === user.email && body?.passwordKey === await derivePasswordKey(user.email, user.password)) { s.loggedIn = true; return json(route, 200, { data: { ok: true } }); }
      return err(route, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (method === 'POST' && path === '/auth/logout') { s.loggedIn = false; return json(route, 204, null); }
    if (method === 'POST' && path === '/auth/forgot-password') return json(route, 202, { data: { sent: true } });
    if (method === 'POST' && path === '/auth/verification/resend') return json(route, 202, { data: { sent: true } });
    if (method === 'POST' && path === '/auth/reset-password') return body?.token === GOOD_TOKEN && /^[A-Za-z0-9_-]{43}$/.test(body?.newPasswordKey ?? '') && body?.newPassword === undefined ? json(route, 200, { data: { reset: true } }) : err(route, 400, 'INVALID_TOKEN', 'Invalid or expired token');
    if (method === 'POST' && path === '/auth/verify-email') return body?.token === GOOD_TOKEN ? json(route, 200, { data: { verified: true } }) : err(route, 400, 'INVALID_TOKEN', 'Invalid or expired token');
    if (!s.loggedIn) return err(route, 401, 'UNAUTHENTICATED', 'Sign in required');
    if (method !== 'GET' && req.headers()['x-csrf-token'] !== CSRF) return err(route, 403, 'CSRF', 'Missing CSRF token');

    if (path === '/auth/me') return json(route, 200, me());
    if (path === '/organization' && method === 'GET') return json(route, 200, { data: s.org ?? { id: u(1), name: 'Mock Shop', currency: 'USD', locale: 'en-US' } });
    if (path === '/organization' && method === 'PATCH') { s.org = { id: u(1), name: 'Mock Shop', currency: 'USD', locale: 'en-US', ...(s.org ?? {}), ...body }; return json(route, 200, { data: s.org }); }
    if (path === '/stores' && method === 'GET') return json(route, 200, { data: s.stores, page: { cursor: null } });
    if (path === '/stores' && method === 'POST') { const st = { id: u(10), active: true, ...body }; s.stores.push(st); return json(route, 201, { data: st }); }
    const stPatch = path.match(/^\/stores\/([^/]+)$/);
    if (stPatch && method === 'PATCH') { const st = s.stores.find((x) => x.id === stPatch[1]); if (!st) return err(route, 404, 'NOT_FOUND', 'Store not found.'); Object.assign(st, body); return json(route, 200, { data: st }); }
    const rgPatch = path.match(/^\/registers\/([^/]+)$/);
    if (rgPatch && method === 'PATCH') { const r = s.registers.find((x) => x.id === rgPatch[1]); if (!r) return err(route, 404, 'NOT_FOUND', 'Register not found.'); Object.assign(r, body); return json(route, 200, { data: r }); }
    if (path === '/products' && method === 'POST') { // the live client sends the first variant flattened into the product body
      const pid = u(500 + s.products.length); const vid = u(600 + s.products.length);
      const v = { id: vid, productId: pid, name: body.variantName ?? 'Default', sku: body.sku, barcode: body.barcode ?? '', priceMinor: body.priceMinor, currency: body.currency, taxRateBps: body.taxRateBps ?? 0, trackStock: true } as unknown as Variant;
      s.products.push({ id: pid, name: body.name as string, categoryId: null, active: true, variants: [v] }); s.stock.set(vid, 0);
      return json(route, 201, { data: { id: pid, variantId: vid } });
    }
    const vPatch = path.match(/^\/variants\/([^/]+)$/);
    if (vPatch && method === 'PATCH') { const v = s.products.flatMap((p) => p.variants).find((x) => x.id === vPatch[1]); if (!v) return err(route, 404, 'NOT_FOUND', 'Variant not found.'); Object.assign(v, body); return json(route, 200, { data: v }); }
    if (path === '/registers' && method === 'GET') return json(route, 200, { data: s.registers, page: { cursor: null } });
    if (path === '/registers' && method === 'POST') { const r = { id: u(20), active: true, ...body }; s.registers.push(r); return json(route, 201, { data: r }); }
    if (path === '/billing/plan') return json(route, 200, { data: { plan: 'free', limits: { stores: 1, registers: 1, products: 500 }, usage: opts.plan ?? { stores: s.stores.length, registers: s.registers.length, products: s.products.length }, providerConnected: false } });
    if (path === '/team/operators') return json(route, 200, { data: [{ id: user.id, email: user.email, role: 'owner', hasPin: false }] });
    if (path === '/categories') return json(route, 200, { data: [], page: { cursor: null } });
    if (path === '/pos/bootstrap' && method === 'GET') {
      if(url.searchParams.get('paged')==='1'){
        const term=(url.searchParams.get('search')??'').toLowerCase();
        if(!term&&opts.bootstrapPageSize){
          const size=opts.bootstrapPageSize,start=Number(url.searchParams.get('cursor')??0),index=start/size;
          if(s.bootstrapFailAfterPages!==undefined&&index>=s.bootstrapFailAfterPages)return err(route,503,'SERVICE_UNAVAILABLE','Catalog temporarily unavailable.');
          if(index>=1&&opts.bootstrapPageDelayMs)await new Promise((resolve)=>setTimeout(resolve,opts.bootstrapPageDelayMs));
          const end=start+size;
          return json(route,200,{data:{categories:[],products:s.products.slice(start,end),stock:[],nextCursor:end<s.products.length?String(end):null}});
        }
        return json(route,200,{data:{categories:[],products:s.products.map(p=>({...p,variants:p.variants.filter(v=>!term||[p.name,v.name,v.sku,v.barcode,...(v.barcodeAliases??[])].some(x=>x?.toLowerCase().includes(term)))})).filter(p=>p.active&&p.variants.length),stock:[],nextCursor:null}});
      }
      return json(route, 200, {
        data: {
          categories: [],
          products: s.products,
          stock: [...s.stock].map(([variantId, quantity]) => ({ variantId, storeId: u(10), quantity, version: 1, lowStockThreshold: 3, avgCostMinor: 0, totalCostMinor: 0 })),
        },
      });
    }
    if (path === '/products' && method === 'GET') { // two pages to prove cursor handling
      const cursor = url.searchParams.get('cursor');
      const all = s.products; const half = Math.ceil(all.length / 2);
      return json(route, 200, cursor ? { data: all.slice(half), page: { cursor: null } } : { data: all.slice(0, half), page: { cursor: all.length > 1 ? 'page2' : null } });
    }
    if(method==='POST'&&/^\/variants\/[^/]+\/barcode(?:\/generate|-aliases(?:\/remove)?)$/.test(path)){
      const v=s.products.flatMap(p=>p.variants).find(v=>v.id===path.split('/')[2]);
      if(!v)return json(route,404,{error:{code:'NOT_FOUND',message:'Variant not found'}});
      if(path.endsWith('/generate')){if(!v.barcode)v.barcode=generateInternalEan13();return json(route,200,{data:{barcode:v.barcode}});}
      if(path.endsWith('/remove'))v.barcodeAliases=(v.barcodeAliases??[]).filter(x=>x!==body.barcode);
      else v.barcodeAliases=[...new Set([...(v.barcodeAliases??[]),String(body.barcode)])];
      return json(route,200,{data:{barcode:body.barcode}});
    }
    if(path==='/inventory/serials/lookup'&&method==='GET')return json(route,200,{data:null});
    if(path==='/inventory/scale-lookup'&&method==='GET')return json(route,200,{data:null});
    if (path === '/variants' && method === 'GET') { // the real Worker serves variants separately from products
      const all = s.products.flatMap((p) => p.variants).filter((v) => (!url.searchParams.get('barcode') || [v.barcode,v.sku,...(v.barcodeAliases??[])].some(code=>scanCodeKey(code)===scanCodeKey(url.searchParams.get('barcode')!))) && (!url.searchParams.get('sku') || v.sku === url.searchParams.get('sku')) && (!url.searchParams.get('productId') || v.productId === url.searchParams.get('productId')));
      const cursor = url.searchParams.get('cursor'); const half = Math.ceil(all.length / 2);
      return json(route, 200, cursor ? { data: all.slice(half), page: { cursor: null } } : { data: all.slice(0, half), page: { cursor: all.length > 1 ? 'vpage2' : null } });
    }
    if(path==='/catalog/import-jobs'&&method==='GET'){
      return json(route,200,{data:[...s.importJobs.values()].map(job=>({
       id:job.id,totalBatches:job.hashes.length,appliedBatches:job.receipts.size,
       createdAt:job.createdAt,completedAt:job.receipts.size===job.hashes.length?job.createdAt:null
      }))});
    }
    if(path==='/catalog/import-jobs'&&method==='POST'){
      const manifest=JSON.stringify({storeId:body?.storeId??null,existingSkuMode:body?.existingSkuMode,
       stockMode:body?.stockMode,hashes:body?.batchHashes});
      let job=[...s.importJobs.values()].find(item=>item.manifest===manifest);
      if(!job){
        job={id:u(9000+s.importJobs.size),manifest,
         hashes:body?.batchHashes??[],receipts:new Map(),createdAt:Math.floor(Date.now()/1000)};
        s.importJobs.set(job.id,job);
      }
      const completedBatches=[...job.receipts.keys()];
      return json(route,completedBatches.length?200:201,{data:{
       id:job.id,totalBatches:job.hashes.length,appliedBatches:completedBatches.length,
       completedBatches
      }});
    }
    const importDetail=path.match(/^\/catalog\/import-jobs\/([^/]+)$/);
    if(importDetail&&method==='GET'){
      const job=s.importJobs.get(importDetail[1]!);
      if(!job)return err(route,404,'NOT_FOUND','Import job not found');
      return json(route,200,{data:{
       id:job.id,totalBatches:job.hashes.length,appliedBatches:job.receipts.size,
       receipts:[...job.receipts].map(([batchIndex,response])=>({batchIndex,response}))
      }});
    }
    if (path === '/catalog/imports' && method === 'POST') { // real contract: client parses Excel/CSV, server validates batches
      const products: Array<{ name: string; variants: Array<{ sku: string; barcode?: string; priceMinor: number }> }> = Array.isArray(body?.products)
        ? body.products
        : (body?.rows ?? []).map((r: { name: string; sku: string; barcode?: string; priceMinor: number }) => ({ name: r.name, variants: [{ sku: r.sku, barcode: r.barcode, priceMinor: r.priceMinor }] }));
      const totalVariants = products.reduce((sum, p) => sum + p.variants.length, 0);
      if (body?.dryRun) return json(route, 200, { data: { dryRun: true, valid: true, count: totalVariants, skipped: [], stockChanges:[], categoriesCreated: [], errors: [] } });
      const job=s.importJobs.get(body?.jobId??'');
      if(body?.jobId&&(!job||!Number.isInteger(body?.batchIndex)||!job.hashes[body.batchIndex]))
        return err(route,409,'IMPORT_PLAN_CONFLICT','Missing immutable import manifest');
      if(job?.receipts.has(body.batchIndex))
        return json(route,200,job.receipts.get(body.batchIndex));
      const created = products.map((p) => {
        const v0 = p.variants[0]!;
        addProduct(p.name, v0.sku, v0.barcode ?? '', v0.priceMinor);
        return { productId: s.products[s.products.length - 1]!.id };
      });
      const receipt={data:{dryRun:false,valid:true,created,updated:[],skipped:[],
       categoriesCreated:[],errors:[]}};
      if(job)job.receipts.set(body.batchIndex,receipt);
      return json(route, 201, receipt);
    }
    if (path === '/media' && method === 'POST') {
      if (opts.noStorage) return err(route, 503, 'STORAGE_UNAVAILABLE', 'Media storage has not been configured.');
      const ct = (req.headers()['content-type'] ?? '').split(';')[0]!; const size = req.postDataBuffer()?.length ?? 0;
      s.mediaUploads.push({ contentType: ct, size });
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(ct)) return err(route, 422, 'INVALID_MEDIA_TYPE', 'Use PNG, JPEG or WebP.');
      const id = u(7000 + s.media.size); s.media.set(id, { contentType: ct, bytes: size });
      return json(route, 201, { data: { id, mimeType: ct, size, url: '/api/v1/media/' + id } });
    }
    const mm = path.match(/^\/media\/([^/]+)$/);
    if (mm && method === 'GET') { const m = s.media.get(mm[1]!); if (!m) return err(route, 404, 'NOT_FOUND', 'Media not found.'); return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64') }); }
    const pm = path.match(/^\/products\/([^/]+)$/);
    if (pm && (method === 'GET' || method === 'PATCH')) {
      const prod = s.products.find((x) => x.id === pm[1]); if (!prod) return err(route, 404, 'NOT_FOUND', 'Product not found.');
      if (method === 'PATCH' && body && 'imageAssetId' in body) (prod as any).imageAssetId = body.imageAssetId;
      return json(route, 200, { data: prod });
    }
    if (path === '/suppliers' && method === 'GET') return json(route, 200, { data: s.suppliers });
    if (path === '/suppliers' && method === 'POST') { if (String(body?.name ?? '').trim().length < 2) return err(route, 422, 'VALIDATION_ERROR', 'Invalid supplier'); const x = { id: u(8000 + s.suppliers.length), createdAt: Math.floor(Date.now() / 1000), email: null, phone: null, ...body }; s.suppliers.push(x); return json(route, 201, { data: x }); }
    const sp = path.match(/^\/suppliers\/([^/]+)$/);
    if (sp && method === 'PATCH') { const x = s.suppliers.find((y) => y.id === sp[1]); if (!x) return err(route, 404, 'NOT_FOUND', 'Supplier not found.'); Object.assign(x, body); return json(route, 200, { data: x }); }
    if (path === '/purchase-orders' && method === 'GET') return json(route, 200, { data: s.pos.map((po) => ({ id: po.id, storeId: po.storeId, supplierId: po.supplierId, supplierName: s.suppliers.find((x) => x.id === po.supplierId)?.name, status: po.status, createdAt: po.createdAt, updatedAt: po.createdAt })) });
    if (path === '/purchase-orders' && method === 'POST') {
      const po = { id: u(9000 + s.pos.length), storeId: body.storeId, supplierId: body.supplierId, status: 'ordered', createdAt: Math.floor(Date.now() / 1000), items: body.items.map((i: any, n: number) => ({ id: u(9500 + s.pos.length * 10 + n), variantId: i.variantId, quantity: i.quantity, unitCostMinor: i.unitCostMinor, receivedQuantity: 0 })) };
      s.pos.unshift(po); return json(route, 201, { data: { id: po.id, storeId: po.storeId, supplierId: po.supplierId, status: 'ordered', items: po.items.map(({ receivedQuantity, ...r }: any) => r) } });
    }
    const pod = path.match(/^\/purchase-orders\/([^/]+)(\/receive)?$/);
    if (pod) {
      const po = s.pos.find((x) => x.id === pod[1]); if (!po) return err(route, 404, 'NOT_FOUND', 'Purchase order not found.');
      if (!pod[2]) return json(route, 200, { data: { ...po, items: po.items.map((i: any) => ({ ...i, name: s.products.flatMap((p) => p.variants).find((v) => v.id === i.variantId)?.sku })) } });
      const key = req.headers()['idempotency-key'];
      if (!key || key !== body.idempotencyKey) return err(route, 422, 'IDEMPOTENCY_REQUIRED', 'Idempotency header must match request.');
      const drop = () => (s.dropNextReceiveResponse ? ((s.dropNextReceiveResponse = false), route.abort('connectionreset')) : null);
      if (s.receipts.has(key)) return drop() ?? json(route, 200, { data: { id: s.receipts.get(key), purchaseOrderId: po.id, replayed: true } });
      for (const r of body.items) { const l = po.items.find((i: any) => i.id === r.itemId); if (!l) return err(route, 404, 'NOT_FOUND', 'Purchase-order line not found.'); if (l.receivedQuantity + r.quantity > l.quantity) return err(route, 409, 'PURCHASE_OVER_RECEIPT', 'Receipt exceeds remaining ordered quantity.'); }
      for (const r of body.items) { const l = po.items.find((i: any) => i.id === r.itemId); l.receivedQuantity += r.quantity; s.stock.set(l.variantId, (s.stock.get(l.variantId) ?? 0) + r.quantity); }
      po.status = po.items.every((i: any) => i.receivedQuantity >= i.quantity) ? 'received' : 'partial'; s.receipts.set(key, u(9900 + s.receipts.size));
      return drop() ?? json(route, 201, { data: { id: s.receipts.get(key), purchaseOrderId: po.id } });
    }
    if (path === '/inventory/transfers' && method === 'GET') return json(route, 200, { data: s.transfers });
    if (path === '/inventory/transfers' && method === 'POST') {
      const key = req.headers()['idempotency-key'];
      if (!key || key !== body.idempotencyKey) return err(route, 422, 'IDEMPOTENCY_REQUIRED', 'Transfer requires matching Idempotency-Key header and body.');
      const reqLines: { variantId: string; quantity: number }[] = Array.isArray(body.lines) ? body.lines : [{ variantId: body.variantId, quantity: body.quantity }];
      for (const l of reqLines) if ((s.stock.get(l.variantId) ?? 0) < l.quantity) return err(route, 409, 'INSUFFICIENT_STOCK', 'Not enough stock at the source store.');
      const prior = s.transfers.find((t) => t.key === key); if (prior) return json(route, 201, { data: { id: prior.id } });
      const first = reqLines[0]!;
      const t = { id: u(3000 + s.transfers.length), key, fromStoreId: body.fromStoreId, toStoreId: body.toStoreId, variantId: first.variantId, quantity: first.quantity, lines: reqLines, status: 'sent', createdAt: Math.floor(Date.now() / 1000), receivedAt: null };
      for (const l of reqLines) s.stock.set(l.variantId, (s.stock.get(l.variantId) ?? 0) - l.quantity);
      s.transfers.unshift(t);
      return json(route, 201, { data: { id: t.id } });
    }
    const rcv = path.match(/^\/inventory\/transfers\/([^/]+)\/receive$/);
    if (rcv && method === 'POST') { const t = s.transfers.find((x) => x.id === rcv[1]); if (!t) return err(route, 404, 'NOT_FOUND', 'Transfer not found.'); if (t.status !== 'sent') return err(route, 409, 'ALREADY_RECEIVED', 'Transfer has already been received.'); t.status = 'received'; t.receivedAt = Math.floor(Date.now() / 1000); return json(route, 200, { data: { id: t.id } }); }
    const cm = path.match(/^\/register-sessions\/([^/]+)\/cash-movements$/);
    if (cm && method === 'GET') {
      const sess=s.sessions.find(x=>x.id===cm[1]);
      if(!sess)return err(route,404,'NOT_FOUND','Register session not found.');
      const events=s.cashMovements.filter(x=>x.sessionId===cm[1])
        .map((x,i)=>({...x,createdAt:Math.floor(Date.now()/1000)-i,actorId:user.id}))
        .reverse();
      const cursor=url.searchParams.get('cursor');
      const at=cursor?events.findIndex(x=>cursor.endsWith(':'+x.id)):-1;
      const start=cursor?(at<0?events.length:at+1):0;
      const page=events.slice(start,start+30);
      return json(route,200,{data:page,page:{cursor:start+30<events.length?
        `${page.at(-1)?.createdAt}:${page.at(-1)?.id}`:null}});
    }
    if (cm && method === 'POST') {
      const key = req.headers()['idempotency-key'];
      if (!key || key !== body.idempotencyKey) return err(route, 422, 'IDEMPOTENCY_REQUIRED', 'Cash movement requires matching key');
      const hash=JSON.stringify({sessionId:cm[1],amountMinor:body.amountMinor,reason:String(body.reason??'').trim()});
      const prior=s.cashKeys.get(key);
      if(prior){
        if(prior.hash!==hash)return err(route,409,'DUPLICATE_IDEMPOTENCY_CONFLICT','Changed cash request');
        return json(route,200,{data:prior.receipt});
      }
      const sess = s.sessions.find((x) => x.id === cm[1]); if (!sess || sess.closedAt) return err(route, 409, 'SESSION_CLOSED', 'Session is closed');
      if (!Number.isSafeInteger(body.amountMinor)||!body.amountMinor || String(body.reason ?? '').trim().length < 3) return err(route, 422, 'VALIDATION_ERROR', 'Invalid cash movement');
      const paid=s.orders.filter(o=>o.registerSessionId===sess.id).reduce((a,o)=>a+(o.totalMinor as number),0);
      const movement=s.cashMovements.filter(x=>x.sessionId===sess.id).reduce((a,x)=>a+x.amountMinor,0);
      if(body.amountMinor<0&&sess.openingCashMinor+paid+movement+body.amountMinor<0)
        return err(route,409,'INSUFFICIENT_DRAWER_CASH','Not enough cash in drawer');
      const receipt={id:u(4000 + s.cashMovements.length+1),amountMinor:body.amountMinor,reason:String(body.reason).trim()};
      s.cashMovements.push({id:receipt.id,sessionId:sess.id,amountMinor:receipt.amountMinor,reason:receipt.reason});
      s.cashKeys.set(key,{hash,receipt});
      if(s.dropNextCashMovementResponse){s.dropNextCashMovementResponse=false;return route.abort('connectionreset');}
      return json(route,201,{data:receipt});
    }
    if (path === '/inventory') return json(route, 200, { data: [...s.stock].map(([variantId, onHand]) => ({ variantId, storeId: u(10), onHand, lowStockThreshold: 3 })), page: { cursor: null } });
    if (path === '/customers') return json(route, 200, { data: [], page: { cursor: null } });
    if (path === '/register-sessions/open') {
      const sess = { id: u(800 + s.sessions.length), registerId: body.registerId, storeId: u(10), openedAt: new Date().toISOString(), openingCashMinor: body.openingCashMinor };
      s.sessions.push(sess); return json(route, 201, { data: sess });
    }
    if (path === '/register-sessions/active') { const a = s.sessions.find((x) => x.registerId === url.searchParams.get('registerId') && !x.closedAt); return a ? json(route, 200, { data: a }) : err(route, 404, 'NOT_FOUND', 'No active session'); }
    if (path.endsWith('/close') && path.startsWith('/register-sessions/')) {
      const sess = s.sessions.find((x) => path.includes(x.id))!;
      const key=req.headers()['idempotency-key']??null;
      if(key!==(body.idempotencyKey??null))return err(route,422,'IDEMPOTENCY_REQUIRED','Close reference mismatch');
      const hash=JSON.stringify({closingCashMinor:body.closingCashMinor,notes:body.notes??null});
      const prior=s.closeKeys.get(sess.id);
      if(sess.closedAt){
        if(!key||!prior||prior.key!==key)return err(route,409,'SESSION_CLOSED','Session already closed');
        if(prior.hash!==hash)return err(route,409,'DUPLICATE_IDEMPOTENCY_CONFLICT','Close body changed');
        return json(route,200,{data:{id:sess.id,closedAt:prior.closedAt,closingCashMinor:prior.closingCashMinor}});
      }
      sess.closedAt=new Date().toISOString();sess.closingCashMinor=body.closingCashMinor;
      const closedAt=Math.floor(Date.now()/1000);
      if(key)s.closeKeys.set(sess.id,{key,hash,closedAt,closingCashMinor:body.closingCashMinor});
      if(s.dropNextCloseResponse){s.dropNextCloseResponse=false;return route.abort('connectionreset');}
      return json(route,200,{data:{id:sess.id,closedAt,closingCashMinor:body.closingCashMinor}});
    }
    if (/^\/register-sessions\/[^/]+\/summary$/.test(path)) {
      const sess = s.sessions.find((x) => path.includes(x.id))!;
      const total = s.orders.reduce((a, o) => a + (o.totalMinor as number), 0);
      const expected = sess.openingCashMinor + total + s.cashMovements.filter((m) => m.sessionId === sess.id).reduce((a, m) => a + m.amountMinor, 0);
      const events=s.cashMovements.filter(m=>m.sessionId===sess.id);
      return json(route, 200, { data: { session: { openingCashMinor: sess.openingCashMinor }, expectedCashMinor: expected,
        cashDifferenceMinor: (sess.closingCashMinor as number) - expected, payments: [{ method: 'cash', transactions: s.orders.length, amountMinor: total }],
        cashSalesMinor:total,cashInMinor:events.filter(m=>m.amountMinor>0).reduce((a,m)=>a+m.amountMinor,0),
        cashOutMinor:-events.filter(m=>m.amountMinor<0).reduce((a,m)=>a+m.amountMinor,0),
        cashRefundMinor:0,cashMovementCount:events.length,closeAuditCount:sess.closedAt?1:0,cashSnapshotDriftMinor:0 } });
    }
    if(path==='/checkout/quote'&&method==='POST'){
      const sess=s.sessions.find(x=>x.id===body.registerSessionId);
      if(!sess||sess.closedAt)return err(route,409,'SESSION_CLOSED','Session is closed');
      const lines=[];
      let subtotalMinor=0,discountMinor=0,taxMinor=0,totalMinor=0;
      for(const l of body.lines){
        const v=s.products.flatMap(p=>p.variants).find(x=>x.id===l.variantId);
        if(!v)return err(route,422,'INVALID_CHECKOUT','Unknown item');
        if(v.trackStock&&(s.stock.get(v.id)??0)<l.quantity)return err(route,409,'STOCK_CONFLICT','Insufficient stock');
        const sub=v.priceMinor*l.quantity,disc=l.discountMinor??0,tax=Math.round((sub-disc)*v.taxRateBps/10000),total=sub-disc+tax;
        subtotalMinor+=sub;discountMinor+=disc;taxMinor+=tax;totalMinor+=total;
        lines.push({variantId:v.id,quantity:l.quantity,unitPriceMinor:v.priceMinor,discountMinor:disc,taxMinor:tax,taxMode:'exclusive',totalMinor:total});
      }
      const expiresAt=Math.floor(Date.now()/1000)+300;
      return json(route,200,{data:{quoteToken:expiresAt+'.'+'a'.repeat(64),expiresAt,currency:s.org?.currency??'USD',cashRoundingMinor:0,subtotalMinor,discountMinor,taxMinor,totalMinor,lines}});
    }
    if (path === '/checkout' && method === 'POST') {
      s.checkoutCalls += 1;
      const key = req.headers()['idempotency-key'];
      if (!key || key !== body.idempotencyKey) return err(route, 400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header must match the body');
      const hash = JSON.stringify([body.lines, body.tender, body.registerSessionId]);
      const prior = s.idem.get(key);
      const respond = (order: Record<string, unknown>) => (s.dropNextCheckoutResponse ? ((s.dropNextCheckoutResponse = false), route.abort('connectionreset')) : json(route, 200, { data: saleReceiptOf(order) }));
      if (prior) { if (prior.hash !== hash) return err(route, 409, 'DUPLICATE_IDEMPOTENCY_CONFLICT', 'Key reused with a different request'); return respond(s.orders.find((o) => o.id === prior.orderId)!); }
      const sess = s.sessions.find((x) => x.id === body.registerSessionId);
      if (!sess || sess.closedAt) return err(route, 409, 'SESSION_CLOSED', 'Session is closed');
      let sub = 0; let tax = 0; const lines: Record<string, unknown>[] = [];
      for (const l of body.lines) { // SERVER ignores any client price; recompute from the catalog
        const v = s.products.flatMap((p) => p.variants).find((x) => x.id === l.variantId); const p = s.products.find((x) => x.variants.some((vv) => vv.id === l.variantId));
        if (!v || !p) return err(route, 422, 'VALIDATION_ERROR', 'Unknown item');
        if ((s.stock.get(v.id) ?? 0) < l.quantity) return err(route, 409, 'STOCK_CONFLICT', 'Insufficient stock', [{ variantId: v.id, name: p.name, available: s.stock.get(v.id) ?? 0 }]);
        const lineSub = v.priceMinor * l.quantity; const disc = l.discountMinor ?? 0; const t = Math.round((lineSub - disc) * v.taxRateBps / 10000);
        sub += lineSub; tax += t; lines.push({ id: u(900 + lines.length), variantId: v.id, name: p.name, sku: v.sku, quantity: l.quantity, unitPriceMinor: v.priceMinor, discountMinor: disc, taxMinor: t, totalMinor: lineSub - disc + t });
        s.stock.set(v.id, (s.stock.get(v.id) ?? 0) - l.quantity);
      }
      const total = lines.reduce((a, l) => a + (l.totalMinor as number), 0);
      if (body.tender.amountMinor < total) return err(route, 422, 'TENDER_MISMATCH', 'Cash tendered is less than the total');
      s.seq += 1;
      const order = { id: u(1000 + s.seq), number: `ORD-${s.seq}`, storeId: u(10), createdAt: new Date().toISOString(), status: 'completed', currency: 'USD', subtotalMinor: sub, discountMinor: 0, taxMinor: tax, totalMinor: total, lines, payments: [{ id: u(2000 + s.seq), method: body.tender.method, amountMinor: body.tender.amountMinor, changeMinor: body.tender.amountMinor - total, confirmedBy: 'cashier' }] };
      s.orders.unshift(order); s.idem.set(key, { hash, orderId: order.id as string });
      return respond(order);
    }
    if (path === '/orders' && method === 'GET') return json(route, 200, { data: s.orders, page: { cursor: null } });
    const oid = path.match(/^\/orders\/([^/]+)(\/receipt)?$/);
    if (oid) { const o = s.orders.find((x) => x.id === oid[1]); if (!o) return err(route, 404, 'NOT_FOUND', 'Order not found'); return json(route, 200, { data: oid[2] ? receiptOf(o) : o }); }
    if (path === '/reports/summary') return json(route, 200, { data: { currency: 'USD', grossSalesMinor: s.orders.reduce((a, o) => a + (o.totalMinor as number), 0), netSalesMinor: 0, orderCount: s.orders.length, averageOrderMinor: 0, refundsMinor: 0, taxMinor: 0, cogsMinor: 0, grossMarginMinor: 0, byTender: [], byDay: [] } });
    if (path === '/reports/valuation') return json(route, 200, { data: { totalUnits: 0, totalCostMinor: 0, totalRetailMinor: 0, potentialProfitMinor: 0, marginBps: 0, byCategory: [], rows: [] } });
    return err(route, 404, 'NOT_FOUND', `Unmocked ${method} ${path}`);
  }
  // The real Worker answers POST /checkout with a compact SaleReceipt; the client then fetches /orders/:id/receipt.
  const saleReceiptOf = (o: Record<string, any>) => ({ id: o.id, status: 'completed', currency: o.currency, subtotalMinor: o.subtotalMinor, discountMinor: o.discountMinor, taxMinor: o.taxMinor, totalMinor: o.totalMinor, changeMinor: o.payments[0].changeMinor, storeId: o.storeId, paymentMethod: o.payments[0].method, paymentVerification: 'cashier_attested', createdAt: Math.floor(Date.now() / 1000) });
  const receiptOf = (order: Record<string, unknown>) => ({ order, store: { name: 'Main' }, organization: { name: 'Mock Shop' }, printedAt: new Date().toISOString() });

  return { state: s, install: async (page: Page) => { await page.route('**/api/v1/**', handle); }, addProduct };
}
