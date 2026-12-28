import { create } from 'zustand';
import { modeKey } from './shop-mode';

/** The cart holds only variant ids and quantities. Prices, tax and stock are always the server's. */
export type CartLine = { variantId: string; quantity: number; /** Lets the cart page load the product in one request; optional for carts saved before it existed. */ productId?: string };
export const CART_KEY = 'shop-cart-v1';
/** The live key, or the separate demo key while the demo shop is open. */
const cartKey = () => modeKey(CART_KEY);
export const MAX_QTY = 20;
export const MAX_LINES = 30; // matches the order request limit

const clamp = (n: number) => Math.min(MAX_QTY, Math.max(1, n));
const isQty = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1;

/** Reads and repairs persisted lines; anything unreadable yields an empty cart. */
export function parseCart(raw: string | null): CartLine[] {
  if (!raw) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  const merged = new Map<string, number>();
  const products = new Map<string, string>();
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const { variantId, quantity, productId } = item as Record<string, unknown>;
    if (typeof variantId !== 'string' || !variantId || variantId.length > 64 || !isQty(quantity)) continue;
    merged.set(variantId, clamp((merged.get(variantId) ?? 0) + quantity));
    if (typeof productId === 'string' && productId && productId.length <= 64) products.set(variantId, productId);
    if (merged.size >= MAX_LINES) break;
  }
  return [...merged].map(([variantId, quantity]) => {
    const productId = products.get(variantId);
    return productId ? { variantId, quantity, productId } : { variantId, quantity };
  });
}

function load(): CartLine[] { try { return parseCart(localStorage.getItem(cartKey())); } catch { return []; } }
function save(lines: CartLine[]) { try { localStorage.setItem(cartKey(), JSON.stringify(lines)); } catch { /* storage blocked: the cart lasts for this tab only */ } }

type CartState = {
  lines: CartLine[];
  /** Returns true only when the cart actually changed (false when the line limit or the per-item cap blocked it). */
  add: (variantId: string, qty?: number, productId?: string) => boolean;
  setQty: (variantId: string, qty: number) => void;
  remove: (variantId: string) => void;
  clear: () => void;
};

export const useCart = create<CartState>((set, get) => {
  const commit = (lines: CartLine[]) => { save(lines); set({ lines }); };
  return {
    lines: load(),
    add: (variantId, qty = 1, productId) => {
      if (!isQty(qty)) return false;
      const { lines } = get();
      const existing = lines.find((l) => l.variantId === variantId);
      if (existing) {
        const quantity = clamp(existing.quantity + qty);
        if (quantity === existing.quantity) return false;
        commit(lines.map((l) => (l === existing ? { ...l, quantity } : l)));
        return true;
      }
      if (lines.length >= MAX_LINES) return false;
      commit([...lines, productId ? { variantId, quantity: clamp(qty), productId } : { variantId, quantity: clamp(qty) }]);
      return true;
    },
    setQty: (variantId, qty) => {
      const { lines } = get();
      if (!lines.some((l) => l.variantId === variantId)) return;
      if (!Number.isFinite(qty) || qty < 1) { commit(lines.filter((l) => l.variantId !== variantId)); return; }
      commit(lines.map((l) => (l.variantId === variantId ? { ...l, quantity: clamp(Math.floor(qty)) } : l)));
    },
    remove: (variantId) => commit(get().lines.filter((l) => l.variantId !== variantId)),
    clear: () => commit([]),
  };
});

/** Re-reads the cart after the shop mode changes, so a demo cart and a live cart never share lines. */
export const reloadCart = () => useCart.setState({ lines: load() });

export const cartCount = (lines: readonly CartLine[]) => lines.reduce((n, l) => n + l.quantity, 0);

// Keep several open tabs in step.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => { if (e.key === cartKey() || e.key === null) useCart.setState({ lines: load() }); });
}
