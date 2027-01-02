import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, preload } from 'react-dom';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, SlidersHorizontal, LayoutGrid, List, LockKeyhole, Pause, PackageSearch, ScanBarcode, Search, RotateCcw, Store as StoreIcon } from 'lucide-react';
import { Banner, Button, Dialog, Dropdown, EmptyState, LoadingBlock, SearchInput, StatusBadge, useAnnounce, useToast } from '@storefront/ui';
import { StorefrontApiError } from '../../lib/api';
import { useSession } from '../../state/session';
import { cartItemCount, estimateTotals, scopeKeyOf, useCart, type CartState } from '../../state/cart';
import { useConnectivity } from '../../state/connectivity';
import { registerShortcutAction, shortcutKeys, usePrefs } from '../../state/prefs';
import { cacheSession, getJsonCache, putJsonCache, deleteCurrentCart, deleteHeldCart, transitionCartDraft, listHeldCarts, loadCurrentCart, readCachedSession, saveCurrentCart, useLiveQuery, type CartDraftRecord, type Scope } from '../../lib/offline-db';
import { buildScanIndex, indexedExactMatches, fuzzySearch, uniqueNameMatch } from '../../lib/fuzzy';
import { newId, formatDateTime } from '../../lib/format';
import { useMoney } from '../../components/useMoney';
import { ErrorPanel } from '../../components/QueryBoundary';
import type { Category, Register, RegisterSession } from '../../api';
import { useCatalog, useRemoteCatalog, useStock, type Sellable } from './catalog';
import { CartPanel } from './Cart';
import { CashMovementDialog, CloseShift, NoSaleDrawerDialog, OpenShift, ShiftHistoryDialog, ShiftReportDialog } from './Shift';
import { PayDialog } from './PayDialog';
import { UnsyncedSales } from './Unsynced';
import { hasDemoCategoryArt, ProductArtwork } from '../../components/ProductArtwork';
import { ReceiptActions } from './Receipt';
import { LockScreenDialog } from './LockScreenDialog';
import { useScanHandler } from '../../lib/scan/ScanProvider';
import { useUnknownCode } from '../barcodes/useUnknownCode';
import { CatalogLoadStatus, catalogLoadState, scanMissMessage } from './CatalogLoadStatus';
import { playScanSound } from '../../lib/scan-sound';
import { canAcceptRegisterInput, isRegisterEditable, registerOverlayOpen, orderedFavorites } from './interaction';
import { QuickAccess, useRegisterFavorites } from './QuickAccess';
import type { Receipt } from '../../api';
import { CustomerDisplayControl } from './CustomerDisplay';
import { useRegisterOwnership } from './ownership';
import { quantityAllowed, knownQuantityLimit } from './quantity';

export function Register() {
  const { accountId, organizationId, workspace, mode } = useSession();
  // Fetch the sprite while the shift opens so the first scan needn't compete with tile loading.
  if (mode === 'demo' && hasDemoCategoryArt(workspace.storeId)) {
    preload('/artwork/categories-v1.webp', { as: 'image' });
  }
  return <RegisterWorkspace key={JSON.stringify([accountId,organizationId,workspace.storeId,workspace.registerId])}/>;
}

function RegisterWorkspace() {
  const { api, me, workspace, setRegister, accountId, organizationId, can } = useSession();
  const { fmt } = useMoney();
  const toast = useToast();
  const announce = useAnnounce();
  const qc = useQueryClient();
  const scannerMode = usePrefs((s) => s.scannerMode);
  const shortcutPreset = usePrefs((s) => s.registerShortcuts);
  const keys = shortcutKeys(shortcutPreset);
  const registerDensity = usePrefs((s) => s.registerDensity);
  const [toolsOpen, setToolsOpen] = useState(false);
  const setRegisterDensity = usePrefs((s) => s.setRegisterDensity);
  const setScannerMode = usePrefs((s) => s.setScannerMode);
  const online = useConnectivity((s) => s.browserOnline && s.serviceReachable);
  const cart = useCart();
  const storeId = workspace.storeId;
  const registerId = workspace.registerId;

  const registersQ = useQuery({
    queryKey: ['registers'], retry: false,
    queryFn: async () => {
      const scopeKey = { accountId, organizationId };
      try { const list = await api.listRegisters(); await putJsonCache(scopeKey, 'registers', list); return list; }
      catch (e) { if (e instanceof StorefrontApiError && (e.status === 0 || e.status >= 500)) { const cached = await getJsonCache<Register[]>(scopeKey, 'registers'); if (cached) return cached; } throw e; }
    },
  });
  const storeRegisters = useMemo(() => (registersQ.data ?? []).filter((r) => r.storeId === storeId && r.active), [registersQ.data, storeId]);

  // Auto-pick the only register of a store.
  useEffect(() => { if (!registerId && storeRegisters.length === 1) setRegister(storeRegisters[0]!.id); }, [registerId, storeRegisters, setRegister]);
  const validRegisterId = storeRegisters.some((r) => r.id === registerId) ? registerId : null;

  const storeScope: Scope | null = storeId && me?.organization ? { accountId, organizationId, storeId } : null;
  const scope = storeScope && validRegisterId ? ({ ...storeScope, registerId: validRegisterId } as Required<Scope>) : null;

  const sessionQ = useQuery({
    queryKey: ['session', validRegisterId], enabled: !!validRegisterId, retry: false, staleTime: 0,
    queryFn: async (): Promise<{ session: RegisterSession | null; cached: boolean }> => {
      try {
        const s = await api.activeSession(validRegisterId!);
        if (scope) { if (s) await cacheSession(scope, s); }
        return { session: s, cached: false };
      } catch (e) {
        if (e instanceof StorefrontApiError && (e.status === 0 || e.status >= 500) && scope) {
          const cached = await readCachedSession<RegisterSession>(scope);
          if (cached && !cached.closedAt) return { session: cached, cached: true };
        }
        throw e;
      }
    },
  });
  const session = sessionQ.data?.session ?? null;

  const catalogQ = useCatalog(storeScope);
  const stockQ = useStock(storeId);
  const baseCatalog = catalogQ.data?.items ?? [];

  /* ---- cart persistence (per account/org/store/register) ---- */
  const key = scope ? scopeKeyOf(scope) : null;
  const ownership = useRegisterOwnership(key);
  const owned = ownership.status === 'owned';
  const [hydrated, setHydrated] = useState<string | null>(null);
  const [hydrateError,setHydrateError]=useState(false);
  const [hydrateRetry,setHydrateRetry]=useState(0);
  const activeScope=useRef<string|null>(null);
  const inputGeneration=useRef(0);
  const inputSession=useRef<string|null>(null);
  const pendingLookup=useRef(false);
  const mounted=useRef(false);
  const draftBusy=useRef(false);
  const [draftMoving,setDraftMoving]=useState(false);
  const ready=owned && !!key && hydrated===key && cart.scopeKey===key;
  const favorites=useRegisterFavorites(scope,key);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;activeScope.current=null;};},[]);
  useEffect(() => {
    if (!scope || !key || !owned) return;
    let live = true;
    setHydrateError(false);setHydrated(null);
    void loadCurrentCart<CartState>(scope).then((saved) => { if (live) { if(saved&&!Array.isArray(saved.lines))throw Error('Invalid saved cart');cart.hydrate(key, saved); setHydrated(key); } }).catch(()=>{if(live)setHydrateError(true);});
    return () => { live = false; activeScope.current=null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key,hydrateRetry,owned]);
  useEffect(() => {
    if (!scope || !key || !ready || draftBusy.current) return;
    // Persist immediately (IndexedDB writes are cheap and ordered) so leaving the screen can never lose a cart.
    void (cart.lines.length ? saveCurrentCart(scope, { lines: cart.lines, orderDiscount: cart.orderDiscount, customer: cart.customer }) : deleteCurrentCart(scope)).catch(()=>{toast.show('Cart could not be saved on this device. Do not reload or leave this register until storage is available.','danger');});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart.lines, cart.orderDiscount, cart.customer, key, ready]);
  // Never leave another register's / account's cart in memory.
  useEffect(() => () => { useCart.getState().clear(); }, []);

  /* ---- search, categories, scanning ---- */
  const [search, setSearch] = useState('');
  const [scanOnly,setScanOnly]=useState(false);
  const [category, setCategory] = useState<string | null>(null);
  const [onlyFavorites,setOnlyFavorites]=useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const categoriesQ = useQuery({
    queryKey: ['categories'], retry: false, staleTime: 5 * 60_000,
    queryFn: async () => {
      const scopeKey = { accountId, organizationId };
      try { const list = await api.listCategories(); await putJsonCache(scopeKey, 'categories', list); return list; }
      catch (e) { if (e instanceof StorefrontApiError && (e.status === 0 || e.status >= 500)) { const cached = await getJsonCache<Category[]>(scopeKey, 'categories'); if (cached) return cached; } throw e; }
    },
  });
  const categoryNames = useMemo(() => new Map(categoriesQ.data?.map(c => [c.id, c.name])), [categoriesQ.data]);
  const remote=useRemoteCatalog(storeScope,search,category,online&&!onlyFavorites&&!scanOnly);
  const catalog=useMemo(()=>{if(!search.trim()||onlyFavorites||scanOnly||!remote.data)return baseCatalog;const map=new Map(baseCatalog.map(p=>[p.variantId,p]));for(const p of remote.data)map.set(p.variantId,p);return [...map.values()];},[baseCatalog,remote.data,search,onlyFavorites,scanOnly]);
  const scanIndex = useMemo(() => buildScanIndex(catalog), [catalog]);
  const backorderIds = useMemo(() => new Set(catalog.filter(item=>item.allowBackorder).map(item=>item.variantId)), [catalog]);
  const visible = useMemo(() => {
    const inCat = onlyFavorites ? orderedFavorites(catalog,favorites.ids) : category ? catalog.filter((c) => c.categoryId === category) : catalog;
    return fuzzySearch(inCat, search.trim(), 200);
  }, [catalog, category, search, onlyFavorites, favorites.ids]);

  const addItem = useCallback((item: Sellable, scanned = false) => {
    if(!canAcceptRegisterInput(key,activeScope.current))return;
    const avail = stockQ.data?.get(item.variantId);
    const inCart=useCart.getState().lines.find(l=>l.variantId===item.variantId)?.quantity??0;
    if(item.trackingMode==='serial'&&!item.serialItemId){toast.show(`${item.name}: scan the unit serial or IMEI to add it.`, 'danger');announce('Scan the unit serial or IMEI',true);return;}
    if(item.measurementMode==='weighted'&&!item.selectedQuantity){toast.show(`${item.name}: scan the printed scale barcode to add its exact weight.`, 'danger');announce('Scan the scale barcode',true);return;}
    if(item.serialItemId&&useCart.getState().lines.some(l=>l.serialItemIds?.includes(item.serialItemId!))){toast.show(`${item.serialNumber??'Serial'} is already in the cart.`,'danger');return;}
    if (!quantityAllowed(inCart,inCart+(item.selectedQuantity??1),knownQuantityLimit(item.trackStock,item.allowBackorder,avail))) { toast.show(`${item.name}: available stock is already in the cart or sold out.`, 'danger'); announce(`${item.name} is out of stock`, true); return; }
    cart.add({ variantId: item.variantId, name: item.name, sku: item.sku, unitPriceMinor: item.priceMinor, taxRateBps: item.taxRateBps, taxMode:item.taxMode??'exclusive', trackStock: item.trackStock,
      trackingMode:item.trackingMode??'none',batchTracking:item.batchTracking,measurementMode:item.measurementMode,quantityScale:item.quantityScale,priceBasisQuantity:item.priceBasisQuantity,quantityStep:item.quantityStep,unit:item.unit,...(item.serialItemId?{serialItemIds:[item.serialItemId],serialNumbers:[item.serialNumber??item.serialItemId]}:{}) },item.selectedQuantity??1);
    const qty = (useCart.getState().lines.find((l) => l.variantId === item.variantId)?.quantity ?? 1);
    announce(`${item.name} added. Quantity ${qty}.`);
    if (scanned && qty > inCart && usePrefs.getState().scanSound) playScanSound();
  }, [cart, stockQ.data, toast, announce,key]);

  function selectProduct(item: Sellable) {
    addItem(item);
    // Preserve scanner focus without raising the virtual keyboard for touch sales.
    if (window.matchMedia('(pointer: fine)').matches) searchRef.current?.focus({ preventScroll: true });
  }

  const handleCodeRef = useRef<(c: string) => void>(() => undefined);
  const reportUnknown = useUnknownCode(useCallback((c: string) => handleCodeRef.current(c), []));
  const handleCode = useCallback(async (raw: string, manualNameCandidate?: Sellable) => {
    const code = raw.trim();
    if (!code || !canAcceptRegisterInput(key,activeScope.current)) return;
    const hits=indexedExactMatches(scanIndex,code);
    if(hits.length>1){toast.show('Ambiguous barcode or SKU. Ask a manager to resolve it.','danger');announce('Ambiguous barcode',true);return;}
    if(hits[0]){addItem(hits[0], true);setSearch('');return;}
    if (online) {
      if(pendingLookup.current){toast.show('Another code is being verified. Rescan this code after lookup completes.','danger');return;}
      pendingLookup.current=true;
      const generation=inputGeneration.current;
      try {
        const v = await api.findVariantByCode(code,scope?.storeId);
        if(generation!==inputGeneration.current||!canAcceptRegisterInput(key,activeScope.current))return;
        if (v) { const known = catalog.find((c) => c.variantId === v.id); addItem({ variantId: v.id, productId: v.productId, productName: known?.productName ?? v.name, variantName: known?.variantName ?? v.name, name: known?.name ?? v.name, imageUrl: known?.imageUrl, sku: v.sku, barcode: v.barcode ?? null, barcodeAliases:v.barcodeAliases??[], priceMinor: v.priceMinor, taxRateBps: v.taxRateBps ?? me?.organization?.defaultTaxRateBps ?? 0, taxMode:v.taxMode??'exclusive', categoryId: null, trackStock: v.trackStock, allowBackorder: !!v.allowBackorder,
          trackingMode:v.trackingMode??'none',batchTracking:v.batchTracking,measurementMode:v.measurementMode,quantityScale:v.quantityScale,priceBasisQuantity:v.priceBasisQuantity,quantityStep:v.quantityStep,unit:v.unit,selectedQuantity:v.selectedQuantity,serialItemId:v.selectedSerialItem?.id,serialNumber:v.selectedSerialItem?.identifier }, true); setSearch(''); return; }
      } catch { if(canAcceptRegisterInput(key,activeScope.current)){toast.show('Unable to verify the code. Try again or select the product directly.', 'danger'); announce('Code lookup unavailable', true);} return; }
      finally{pendingLookup.current=false;}
    }
    if (manualNameCandidate) { addItem(manualNameCandidate); setSearch(''); return; }
    const loadState=catalogLoadState(catalogQ.data);const miss=scanMissMessage(code,loadState,online);
    // Only a confirmed miss (server checked, or catalog fully loaded) may offer to link; a partial catalog must not.
    if(online||loadState==='complete')reportUnknown(code,miss);else{toast.show(miss,'danger');announce(miss,true);}
  }, [scanIndex, catalog, addItem, online, api, me, toast, announce,key,catalogQ.data?.complete,catalogQ.data?.loadError,reportUnknown]);
  handleCodeRef.current=(c)=>void handleCode(c);

  /* ---- hold / resume ---- */
  const held = useLiveQuery(() => (scope ? listHeldCarts(scope) : Promise.resolve([] as CartDraftRecord[])), [key], [] as CartDraftRecord[]);
  const [heldOpen, setHeldOpen] = useState(false);
  const [heldSearch,setHeldSearch]=useState('');
  const filteredHeld=held.filter(h=>!heldSearch.trim()||(h.label??'').toLowerCase().includes(heldSearch.trim().toLowerCase()));
  const moveDraft=useCallback(async(resumeKey?:string)=>{
    if(!scope||!ready||draftBusy.current)return;
    const current=useCart.getState();
    if(current.scopeKey!==key||(!resumeKey&&!current.lines.length))return;
    const state:CartState={lines:current.lines,orderDiscount:current.orderDiscount,customer:current.customer};
    const previous=state.lines.length?{id:newId(),data:state,label:`${state.customer?.name??'Walk-in'} · ${cartItemCount(state.lines)} items · ${fmt(estimateTotals(state).totalMinor)}`}:undefined;
    draftBusy.current=true;activeScope.current=null;inputGeneration.current++;setDraftMoving(true);
    try{
      const next=await transitionCartDraft<CartState>(scope,{previous,resumeKey});
      if(!mounted.current||useCart.getState().scopeKey!==key)return;
      cart.hydrate(key!,next);
      setHeldOpen(false);
      toast.show(resumeKey?'Held sale resumed':'Sale held. Resume it from “Held”.');
      announce(resumeKey?'Held sale resumed':'Sale held');
    }catch{if(mounted.current)toast.show('Unable to move the sale. Existing drafts have been kept.','danger');}
    finally{draftBusy.current=false;if(mounted.current)setDraftMoving(false);}
  },[scope,ready,key,cart,fmt,toast,announce]);
  const holdCurrent=()=>moveDraft();
  const resume=(rec:CartDraftRecord)=>moveDraft(rec.key);

  /* ---- dialogs ---- */
  const [payOpen, setPayOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [cashOpen, setCashOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reportSessionId, setReportSessionId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [locked, setLocked] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [displaySale,setDisplaySale]=useState<{orderId:string;total:string}|null>(null);
  const [stockConflict, setStockConflict] = useState<unknown>(null);
  const modalBusy=draftMoving||payOpen||clearOpen||closeOpen||cashOpen||drawerOpen||reportSessionId!==null||historyOpen||locked||heldOpen||receipt!==null||stockConflict!==null;
  const nextScope=ready&&session&&!modalBusy?key:null;
  const nextSession=session?.id??null;
  if(activeScope.current!==nextScope||inputSession.current!==nextSession)inputGeneration.current++;
  activeScope.current=nextScope;inputSession.current=nextSession;
  useScanHandler({ enabled: !!session && ready && !modalBusy, onScan: (e) => { if (e.source === 'wedge' && !scannerMode) return; void handleCode(e.code); } });
  const totals = ready?estimateTotals(cart):estimateTotals({lines:[],orderDiscount:null,customer:null});
  const count = cartItemCount(cart.lines);
  const stockBlocked = cart.lines.some(l => l.trackStock && !backorderIds.has(l.variantId) && !quantityAllowed(0,l.quantity,knownQuantityLimit(true,false,stockQ.data?.get(l.variantId))));
  const requestPay = () => { if (ready && !stockBlocked && useCart.getState().lines.length) setPayOpen(true); };

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!session || !ready || modalBusy || registerOverlayOpen() || e.defaultPrevented || e.repeat || e.isComposing) return;
      if (e.key === '/' && !isRegisterEditable(e.target)) { e.preventDefault(); setScanOnly(false); searchRef.current?.focus(); }
      else {
        const action = registerShortcutAction(shortcutPreset,e);
        if(action==='hold'){e.preventDefault();void holdCurrent();}
        else if(action==='pay'){e.preventDefault();if(cart.lines.length&&!payOpen&&!stockBlocked)setPayOpen(true);}
      }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [session, holdCurrent, cart.lines.length, payOpen,ready,modalBusy,stockBlocked,shortcutPreset]);

  /* ---- gating screens ---- */
  // The shift/report menu lives in the app top bar to free space on the register.
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => { setTopbarSlot(document.getElementById('topbar-actions')); }, []);
  if (registersQ.isPending) return <div className="page"><LoadingBlock rows={5} label="Loading registers" /></div>;
  if (registersQ.isError) return <div className="page"><ErrorPanel error={registersQ.error} onRetry={() => void registersQ.refetch()} /></div>;
  if (!storeId) return <div className="page"><EmptyState icon={StoreIcon} title="No store selected">Choose a store from the top bar, or create one in Settings.</EmptyState></div>;
  if (!validRegisterId || (sessionQ.isSuccess && !session)) {
    return <OpenShift registers={storeRegisters} registerId={validRegisterId} onPick={setRegister} />;
  }
  if (sessionQ.isPending) return <div className="page"><LoadingBlock rows={4} label="Checking your shift" /></div>;
  if (sessionQ.isError || !session) return <div className="page"><ErrorPanel error={sessionQ.error} onRetry={() => void sessionQ.refetch()} /></div>;

  if(ownership.status==='busy'||ownership.status==='unsupported'||ownership.status==='error')return <div className="page"><Banner tone="warn" title={ownership.status==='busy'?'Register open in another tab':'Exclusive register access unavailable'}>{ownership.status==='busy'?'Close the other register tab before continuing. Your saved cart has not been changed.':'Use a supported browser in a secure context. Storefront will not risk concurrent local draft writes.'}</Banner><Button onClick={ownership.retry}>Retry register access</Button></div>;
  if(hydrateError)return <div className="page"><Banner tone="danger" title="Unable to restore this register's cart">Local storage is unavailable. Sales are blocked to avoid replacing an existing cart.</Banner><Button onClick={()=>setHydrateRetry(x=>x+1)}>Retry cart restore</Button></div>;
  if(!ready||draftMoving)return <div className="page"><LoadingBlock rows={4} label={draftMoving?'Saving sale draft':'Restoring register cart'} /></div>;
  const registerName = storeRegisters.find((r) => r.id === validRegisterId)?.name ?? 'Register';
  const blocked = !scope ? 'Select a register' : stockBlocked ? 'Reduce quantities to available stock before payment.' : undefined;
  const quantityByVariant = new Map(cart.lines.map((line) => [line.variantId, line.quantity]));
  const stockRows = Array.isArray(stockConflict) ? (stockConflict as { variantId?: string; name?: string; available?: number }[]) : [];

  return (
    <div className="pos" data-density={registerDensity}>
      <h1 className="sf-sr-only">Point of sale</h1>
      <section className="pos-main" aria-label="Products">
        <div className="pos-bar">
          <SearchInput ref={searchRef} className="pos-search" icon={<Search size={18} aria-hidden />} shortcut="/" aria-label="Search products by name, SKU or barcode" placeholder={scanOnly?'Scan barcode or SKU':'Search products or scan'}
            value={search} onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter'&&!e.nativeEvent.isComposing&&!e.repeat) { e.preventDefault(); if (search.trim()) void handleCode(search, scanOnly?undefined:uniqueNameMatch(onlyFavorites ? catalog.filter(item=>favorites.ids.includes(item.variantId)) : category ? catalog.filter(item => item.categoryId === category) : catalog, search)); } if (e.key === 'Escape') {setSearch('');setScanOnly(false);} }} />
          <div className="register-tools">
            <Button variant="secondary" icon={<Pause size={18} aria-hidden />} onClick={() => {setHeldSearch('');setHeldOpen(true);}}>Held{held.length ? ` (${held.length})` : ''}</Button>
            {can('sales:refund') ? <Link to="/orders?lookup=1" className="sf-btn sf-btn-secondary"><RotateCcw size={18} aria-hidden />Returns</Link> : null}
            <Button variant="ghost" icon={<LockKeyhole size={18} aria-hidden />} onClick={() => setLocked(true)} title="Lock register or switch cashier">Lock</Button>
            <Button className="register-more" variant="secondary" icon={<SlidersHorizontal size={17} aria-hidden />} aria-expanded={toolsOpen} aria-controls="register-devices" onClick={() => setToolsOpen(!toolsOpen)}>Tools</Button>
            <div id="register-devices" data-open={toolsOpen}>
              <Button variant={scanOnly?'secondary':'ghost'} aria-pressed={scanOnly} onClick={()=>{setScanOnly(!scanOnly);setSearch('');searchRef.current?.focus();}} title="Exact barcode or SKU only">Focus scanner</Button>
              <Button variant={scannerMode ? 'secondary' : 'ghost'} aria-pressed={scannerMode} icon={<ScanBarcode size={18} aria-hidden />} onClick={() => setScannerMode(!scannerMode)} title="Barcode scanner capture">Scanner {scannerMode ? 'on' : 'off'}</Button>
              <CustomerDisplayControl key={session.id} shiftId={session.id} active={ready&&!!session&&!modalBusy} lines={cart.lines} total={fmt(totals.totalMinor)} demo={api.mode==='demo'} confirmed={payOpen?displaySale:null}/>
            </div>
          </div>
        </div>
        {topbarSlot ? createPortal(
  <Dropdown triggerClassName="sf-btn sf-btn-secondary" trigger={<><Clock size={18} aria-hidden /><span className="topbar-reports-label">Reports</span><span className="sf-sr-only"> and shift options for {registerName}</span></>} entries={[
    { type: 'label', id: 'l', label: `${registerName} · opened ${formatDateTime(session.openedAt)}` },
    { id: 'xrep', label: 'X-Report (mid-shift)…', onSelect: () => setReportSessionId(session.id) },
    { id: 'drawer', label: 'Open drawer (No Sale)…', onSelect: () => setDrawerOpen(true) },
    { id: 'cash', label: 'Cash in / out…', onSelect: () => setCashOpen(true) },
    { id: 'hist', label: 'Shift history (X / Z)…', onSelect: () => setHistoryOpen(true) },
    { id: 'close', label: 'Close shift…', onSelect: () => setCloseOpen(true) },
    { id: 'switch', label: 'Switch register', onSelect: () => setRegister(null) },
  ]} />,
          topbarSlot) : null}
        {sessionQ.data?.cached ? <Banner tone="warn" title="Using your last known open shift.">We could not reach the server to verify it. It will be checked when you reconnect.</Banner> : null}
        {catalogQ.data?.fromCache ? <Banner tone="warn" title="Offline catalog.">Showing products saved {catalogQ.data.cachedAt ? formatDateTime(new Date(catalogQ.data.cachedAt).toISOString()) : 'earlier'}. Prices and stock may be out of date.</Banner> : null}
        {catalogQ.data ? <CatalogLoadStatus complete={catalogQ.data.complete} loadError={catalogQ.data.loadError} count={baseCatalog.length} onRetry={() => void catalogQ.refetch()} /> : null}
        <UnsyncedSales catalog={catalog} scope={scope!} onReceipt={(r) => setReceipt(r)} />
        <div className="pos-categories"><div className="chips" role="group" aria-label="Categories">
          <button type="button" className="chip" aria-pressed={category === null&&!onlyFavorites} onClick={() => {setCategory(null);setOnlyFavorites(false);}}>All products</button>
          <button type="button" className="chip" aria-pressed={onlyFavorites} onClick={()=>{setOnlyFavorites(true);setCategory(null);}}>Favorites ({favorites.ids.length})</button>
          <QuickAccess items={catalog} ids={favorites.ids} ready={favorites.ready} busy={favorites.busy} error={favorites.error} onToggle={id=>void favorites.toggle(id)} onMove={(id,direction)=>void favorites.move(id,direction)}/>
          {(categoriesQ.data ?? []).map((c) => <button key={c.id} type="button" className="chip" aria-pressed={category === c.id&&!onlyFavorites} onClick={() => {setCategory(c.id);setOnlyFavorites(false);}}>{c.name}</button>)}
        </div>
          <div className="register-density" role="group" aria-label="Product layout"><Button variant="secondary" aria-label="Comfortable product layout" title="Comfortable product layout" aria-pressed={registerDensity === 'comfortable'} onClick={() => setRegisterDensity('comfortable')} icon={<LayoutGrid size={18} aria-hidden />} /><Button variant="secondary" aria-label="Compact product layout" title="Compact product layout" aria-pressed={registerDensity === 'compact'} onClick={() => setRegisterDensity('compact')} icon={<List size={18} aria-hidden />} /></div>
        </div>
        <div className="pos-scroll">
          {catalogQ.isPending&&!remote.data?.length ? <LoadingBlock rows={6} label="Loading products" /> : catalogQ.isError ? <ErrorPanel error={catalogQ.error} onRetry={() => void catalogQ.refetch()} /> : visible.length === 0 ? (
            <EmptyState icon={PackageSearch} title={search ? 'No matching products' : onlyFavorites ? 'No favorites yet' : 'No products yet'} actions={!search&&!onlyFavorites ? <Link to="/products" className="sf-btn sf-btn-secondary">Add products</Link> : undefined}>
              {search ? `Nothing matches “${search}”. Press Enter to look up an exact barcode or SKU.` : onlyFavorites ? 'Use Manage favorites to pin frequently sold products.' : 'Add products in the catalog to start selling.'}
            </EmptyState>
          ) : (
            registerDensity === 'compact' ? (
              <table className="product-table" aria-label="Products">
                <thead><tr><th scope="col">Product</th><th scope="col">Variant</th><th scope="col">SKU</th><th scope="col" className="num">Stock</th><th scope="col" className="num">Price</th><th scope="col" className="num">In cart</th></tr></thead>
                <tbody>
                  {visible.map((p) => {
                    const avail = stockQ.data?.get(p.variantId);
                    const out = p.trackStock && !p.allowBackorder && avail !== undefined && avail <= 0;
                    const low = p.trackStock && avail !== undefined && avail > 0 && avail <= 5;
                    const inCart = quantityByVariant.get(p.variantId) ?? 0;
                    const variant = p.variantName && p.variantName !== 'Default' ? p.variantName : '';
                    return (
                      <tr key={p.variantId} data-in-cart={inCart > 0} data-out={out}>
                        <td>
                          <button type="button" className="product-row-btn" disabled={out} onClick={() => selectProduct(p)}>
                            <span className="product-row-art"><ProductArtwork name={p.productName} category={categoryNames.get(p.categoryId ?? '')} variantId={p.variantId} imageUrl={p.imageUrl} compact /></span>
                            <strong>{p.productName}{variant ? <span className="sf-sr-only compact-variant"> — {variant}</span> : null}</strong>
                          </button>
                        </td>
                        <td className="muted">{variant || '—'}</td>
                        <td className="mono muted">{p.sku}</td>
                        <td className="num">{out ? <StatusBadge tone="danger">Out</StatusBadge> : low ? <StatusBadge tone="warn">{avail} left</StatusBadge> : p.trackStock && avail !== undefined ? <span className="mono">{avail}</span> : <span className="muted">—</span>}</td>
                        <td className="num mono"><b>{fmt(p.priceMinor)}</b></td>
                        <td className="num">{inCart > 0 ? <span className="product-row-incart"><Check size={13} aria-hidden />{inCart}</span> : <span className="muted">—</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <ul className="product-grid" style={{ listStyle: 'none', margin: 0, padding: 0 }} aria-label="Products">
              {visible.map((p) => {
                const avail = stockQ.data?.get(p.variantId);
                const out = p.trackStock && !p.allowBackorder && avail !== undefined && avail <= 0;
                const low = p.trackStock && avail !== undefined && avail > 0 && avail <= 5;
                const inCart = quantityByVariant.get(p.variantId) ?? 0;
                return (
                  <li key={p.variantId}>
                    <button type="button" className="product-card" data-in-cart={inCart > 0} style={{ width: '100%', height: '100%' }} disabled={out} onClick={() => selectProduct(p)}>
                      <ProductArtwork name={p.productName} category={categoryNames.get(p.categoryId ?? '')} variantId={p.variantId} imageUrl={p.imageUrl} />
                      {inCart > 0 ? <span className="product-cart-count" aria-hidden="true"><Check size={14} />{inCart} in cart</span> : null}
                      <span className="product-body">
                        <strong>{p.productName}</strong>
                        <small>{p.variantName && p.variantName !== 'Default' ? p.variantName : p.sku}</small>
                        <span className="product-foot"><b className="mono">{fmt(p.priceMinor)}</b>{out ? <StatusBadge tone="danger">Out</StatusBadge> : low ? <StatusBadge tone="warn">{avail} left</StatusBadge> : null}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            )
          )}
        </div>
        <div className="kbd-hints sf-no-print" aria-hidden><span><kbd>/</kbd> search</span><span><kbd>Enter</kbd> add exact barcode</span>{keys && <><span><kbd>{keys.hold}</kbd> hold</span><span><kbd>{keys.pay}</kbd> pay</span></>}</div>
      </section>

      <CartPanel open={cartOpen} onCloseSheet={() => setCartOpen(false)} onPay={requestPay} onHold={() => void holdCurrent()} onClear={() => setClearOpen(true)} stock={stockQ.data} backorderIds={backorderIds} canPay={!!scope&&!stockBlocked} payBlockedReason={blocked} />
      <div className="cart-bar sf-no-print">
        <Button variant="secondary" onClick={() => setCartOpen(true)} data-testid="view-cart">View cart · {count}</Button>
        <Button disabled={count === 0||stockBlocked} onClick={requestPay}>Pay {fmt(totals.totalMinor)}</Button>
      </div>

      {scope ? <PayDialog open={payOpen} onClose={() => {setDisplaySale(null);setPayOpen(false);}} cart={cart} scope={scope} sessionId={session.id} onConfirmed={r=>{if(mounted.current&&useCart.getState().scopeKey===key)setDisplaySale({orderId:r.order.id,total:fmt(r.order.totalMinor)});}}
        onFinished={() => { if(!mounted.current||useCart.getState().scopeKey!==key)return;cart.clear(); void deleteCurrentCart(scope).catch(()=>toast.show('Completed sale recorded; local cart cleanup failed. Do not reload until storage is available.','danger')); setCartOpen(false); setSearch(''); window.setTimeout(() => searchRef.current?.focus(), 50); }}
        onSessionClosed={() => { void qc.invalidateQueries({ queryKey: ['session', validRegisterId] }); setPayOpen(false); toast.show('This shift was closed. Open a new shift to keep selling — your cart is saved.', 'danger'); }}
        onStockConflict={(d) => { setStockConflict(d ?? []); void qc.invalidateQueries({ queryKey: ['inventory'] }); }} /> : null}

      <Dialog open={stockConflict !== null} onClose={() => setStockConflict(null)} title="Stock changed" description="Another register sold some of these items. Nothing was charged."
        footer={<><Button variant="secondary" onClick={() => setStockConflict(null)}>Review cart</Button>
          {stockRows.some((r) => typeof r.available === 'number') ? <Button onClick={() => { for (const r of stockRows) if (r.variantId && typeof r.available === 'number') cart.setQty(r.variantId, r.available); setStockConflict(null); setPayOpen(false); }}>Reduce to available</Button> : null}</>}>
        {stockRows.length ? <ul className="list">{stockRows.map((r) => <li key={r.variantId}><span>{r.name ?? cart.lines.find((l) => l.variantId === r.variantId)?.name ?? 'Item'}</span><strong>{r.available ?? 0} available</strong></li>)}</ul> : <p>Some items are no longer available in the requested quantity. Review the cart and try again.</p>}
      </Dialog>

      <Dialog open={clearOpen} onClose={() => setClearOpen(false)} title="Clear this sale?" footer={<><Button variant="secondary" onClick={() => setClearOpen(false)}>Keep</Button><Button variant="danger" onClick={() => { cart.clear(); setClearOpen(false); }} data-autofocus>Clear cart</Button></>}><p>All items will be removed. Use Hold to keep them for later.</p></Dialog>

      <Dialog sheet open={heldOpen} onClose={() => setHeldOpen(false)} title="Held sales" description="Resume a sale you set aside. Held sales are stored on this device.">
        {held.length>0?<SearchInput icon={<Search size={18} aria-hidden />} aria-label="Search held sales" placeholder="Customer, items or total" value={heldSearch} onChange={e=>setHeldSearch(e.target.value)}/>:null}
        {held.length === 0 ? <EmptyState title="Nothing held">Use Hold{keys ? ` (${keys.hold})` : ''} to set a sale aside while serving someone else.</EmptyState> : (
          <ul className="list">{filteredHeld.map((h) => (
            <li key={h.key}><div><strong>{h.label}</strong><small style={{ display: 'block' }}>{formatDateTime(new Date(h.updatedAt).toISOString())}</small></div>
              <div className="row"><Button size="sm" onClick={() => void resume(h)}>Resume</Button><Button size="sm" variant="danger-quiet" onClick={() => void deleteHeldCart(h.key)}>Delete</Button></div></li>))}
          </ul>)}
        {held.length>0&&filteredHeld.length===0?<p>No matching held sales.</p>:null}
      </Dialog>

      <Dialog wide open={!!receipt} onClose={() => setReceipt(null)} title="Receipt" footer={<Button onClick={() => setReceipt(null)}>Close</Button>}>{receipt ? <ReceiptActions receipt={receipt} /> : null}</Dialog>
      <CashMovementDialog open={cashOpen} sessionId={session.id} onClose={() => setCashOpen(false)} />
      <NoSaleDrawerDialog open={drawerOpen} sessionId={session.id} onClose={() => setDrawerOpen(false)} />
      <ShiftReportDialog open={reportSessionId !== null} sessionId={reportSessionId} onClose={() => setReportSessionId(null)} />
      <ShiftHistoryDialog open={historyOpen} storeId={storeId} onClose={() => setHistoryOpen(false)} onSelect={(sid) => { setHistoryOpen(false); setReportSessionId(sid); }} />
      <LockScreenDialog open={locked} onUnlocked={(switched) => { setLocked(false); if (switched) toast.show('Operator switched'); }} />
      <CloseShift open={closeOpen} session={session} onClose={() => setCloseOpen(false)} onClosed={() => { setCloseOpen(false); void qc.invalidateQueries({ queryKey: ['session', validRegisterId] }); if (scope) void import('../../lib/offline-db').then((m) => m.clearCachedSession(scope)); }} />
    </div>
  );
}
