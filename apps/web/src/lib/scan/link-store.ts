import { create } from 'zustand';

export type LinkResult = { variantId: string; role: 'main' | 'alternate' };
export type LinkRequest = { code: string; onLinked?: (r: LinkResult) => void };

/** One global "link this unknown code" prompt, opened from any page. */
export const useLinkPrompt = create<{
  current: LinkRequest | null;
  /** After "Create new product" the scan is replayed once the user is back on `path`. */
  pendingReplay: { code: string; path: string } | null;
  open(req: LinkRequest): void;
  replaceCode(code: string): void;
  close(): void;
  setReplay(r: { code: string; path: string } | null): void;
}>((set, get) => ({
  current: null,
  pendingReplay: null,
  open: (req) => set({ current: req }),
  replaceCode: (code) => { const cur = get().current; if (cur && cur.code !== code) set({ current: { ...cur, code } }); },
  close: () => set({ current: null }),
  setReplay: (pendingReplay) => set({ pendingReplay }),
}));
