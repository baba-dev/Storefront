import { create } from 'zustand';
import { calculateCart,calculateLine } from '@storefront/domain';
import type { Scope } from '../lib/offline-db';

export type CartLine = {
  variantId: string; name: string; sku: string; unitPriceMinor: number; taxRateBps: number; taxMode?:'exclusive'|'inclusive'; quantity: number;
  /** Absolute line discount in minor units (cashier-entered; the server validates and may refuse). */
  discountMinor: number; trackStock: boolean;
  trackingMode?:'none'|'serial';serialItemIds?:string[];serialNumbers?:string[];
  measurementMode?:'unit'|'weighted';quantityScale?:number;priceBasisQuantity?:number;quantityStep?:number;unit?:string;
};
export const lineGrossMinor=(line:Pick<CartLine,'variantId'|'quantity'|'unitPriceMinor'|'priceBasisQuantity'>)=>calculateLine({...line,discountMinor:0,taxRateBps:0,priceBasisQuantity:line.priceBasisQuantity??1}).subtotalMinor;
export const displayQuantity=(line:Pick<CartLine,'quantity'|'quantityScale'|'unit'>)=>line.quantityScale&&line.quantityScale>1?`${(line.quantity/line.quantityScale).toLocaleString(undefined,{maximumFractionDigits:3})} ${line.unit??''}`.trim():String(line.quantity);
export type OrderDiscount = { kind: 'percent'; value: number } | { kind: 'amount'; valueMinor: number } | null;
export type CartState = { lines: CartLine[]; orderDiscount: OrderDiscount; customer: { id: string; name: string } | null };

const empty: CartState = { lines: [], orderDiscount: null, customer: null };
type Store = CartState & {
  scopeKey: string | null;
  hydrate: (scopeKey: string, state: CartState | null) => void;
  add: (line: Omit<CartLine, 'quantity' | 'discountMinor'>, qty?: number) => void;
  setQty: (variantId: string, qty: number) => void;
  remove: (variantId: string) => void;
  setLineDiscount: (variantId: string, minor: number) => void;
  setOrderDiscount: (d: OrderDiscount) => void;
  setCustomer: (c: { id: string; name: string } | null) => void;
  clear: () => void;
  replace: (state: CartState) => void;
};
export const useCart = create<Store>((set) => ({
  ...empty, scopeKey: null,
  hydrate: (scopeKey, state) => set({ ...(state ?? empty), scopeKey }),
  add: (line, qty = 1) => set((s) => {
    if (!Number.isSafeInteger(qty) || qty <= 0) return s;
    const existing = s.lines.find((l) => l.variantId === line.variantId);
    if (existing) return { lines: s.lines.map((l) => (l.variantId === line.variantId ? { ...l, quantity: Math.min(100000, l.quantity + qty),
      serialItemIds:[...(l.serialItemIds??[]),...(line.serialItemIds??[])],serialNumbers:[...(l.serialNumbers??[]),...(line.serialNumbers??[])] } : l)) };
    return { lines: [...s.lines, { ...line, quantity: Math.min(100000,qty), discountMinor: 0 }] };
  }),
  setQty: (variantId, qty) => set((s) => !Number.isSafeInteger(qty) ? s : ({
    lines: qty <= 0 ? s.lines.filter((l) => l.variantId !== variantId) : s.lines.map((l) => {
      if(l.variantId!==variantId)return l;
      const nextQty=l.trackingMode==='serial'?Math.min(l.serialItemIds?.length??0,qty):Math.min(100000,qty);
      return {...l,quantity:nextQty,discountMinor:Math.min(l.discountMinor,lineGrossMinor({...l,quantity:nextQty})),
        ...(l.trackingMode==='serial'?{serialItemIds:l.serialItemIds?.slice(0,nextQty),serialNumbers:l.serialNumbers?.slice(0,nextQty)}:{})};
    }),
  })),
  remove: (variantId) => set((s) => ({ lines: s.lines.filter((l) => l.variantId !== variantId) })),
  setLineDiscount: (variantId, minor) => set((s) => ({ lines: s.lines.map((l) => (l.variantId === variantId ? { ...l, discountMinor: Math.max(0, Math.min(minor, lineGrossMinor(l))) } : l)) })),
  setOrderDiscount: (orderDiscount) => set({ orderDiscount }),
  setCustomer: (customer) => set({ customer }),
  clear: () => set({ ...empty }),
  replace: (state) => set({ ...state }),
}));

export const scopeKeyOf = (s: Scope): string => `${s.accountId}:${s.organizationId}:${s.storeId}:${s.registerId ?? ''}`;

/**
 * Distribute an order-level discount across lines (largest remainder) so it can be expressed
 * with the contract's per-line `discountMinor`. Pure + deterministic: the sum always equals the input.
 */
export function allocateOrderDiscount(lines: readonly { unitPriceMinor: number; quantity: number; discountMinor: number }[], totalDiscountMinor: number): number[] {
  const capacity = lines.map((l) => Math.max(0, lineGrossMinor(l as CartLine) - l.discountMinor));
  const totalCap = capacity.reduce((a, b) => a + b, 0);
  const target = Math.min(Math.max(0, Math.floor(totalDiscountMinor)), totalCap);
  if (target === 0 || totalCap === 0) return lines.map(() => 0);
  const raw = capacity.map((c) => (c * target) / totalCap);
  const base = raw.map((r, i) => Math.min(Math.floor(r), capacity[i]!));
  let remainder = target - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let pass = 0; remainder > 0 && pass < lines.length * 2; pass += 1) {
    const { i } = order[pass % order.length]!;
    if (base[i]! < capacity[i]!) { base[i]! += 1; remainder -= 1; }
  }
  return base;
}

export function orderDiscountMinor(lines: readonly CartLine[], d: OrderDiscount): number {
  if (!d) return 0;
  const net = lines.reduce((a, l) => a + lineGrossMinor(l) - l.discountMinor, 0);
  if (d.kind === 'amount') return Math.min(d.valueMinor, net);
  return Math.min(net, Math.round((net * Math.min(100, Math.max(0, d.value))) / 100));
}

/** Per-line discounts that will be sent to the server: line discount + allocated order discount. */
export function effectiveLineDiscounts(state: CartState): number[] {
  const alloc = allocateOrderDiscount(state.lines, orderDiscountMinor(state.lines, state.orderDiscount));
  return state.lines.map((l, i) => l.discountMinor + (alloc[i] ?? 0));
}

/** ESTIMATE ONLY. The server recomputes everything and its receipt is the source of truth. */
export function estimateTotals(state: CartState) {
  if (state.lines.length === 0) return { subtotalMinor: 0, discountMinor: 0, taxMinor: 0, totalMinor: 0 };
  const discounts = effectiveLineDiscounts(state);
  return calculateCart(state.lines.map((l, i) => ({ variantId: l.variantId, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, discountMinor: discounts[i], taxRateBps: l.taxRateBps, taxMode:l.taxMode??'exclusive',priceBasisQuantity:l.priceBasisQuantity??1 })));
}
export const cartItemCount = (lines: readonly CartLine[]) => lines.reduce((a, l) => a + (l.measurementMode==='weighted'?1:l.quantity), 0);
