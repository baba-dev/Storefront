export type ScanSource = 'wedge' | 'camera' | 'manual';
export type ScanEvent = { code: string; source: ScanSource };
export type ScanHandler = {
  id: string;
  /** A modal handler receives scans even when a dialog is open, and suspends every non-modal handler. */
  modal?: boolean;
  priority?: number;
  /** Default true: skipped while a dialog is open (unless a modal handler exists). */
  blockOnOverlay?: boolean;
  onScan: (e: ScanEvent) => void;
};

export function createHandlerStack() {
  const entries: { handler: ScanHandler; order: number }[] = [];
  let counter = 0;
  const rank = (a: { handler: ScanHandler; order: number }, b: { handler: ScanHandler; order: number }) =>
    (b.handler.priority ?? 0) - (a.handler.priority ?? 0) || b.order - a.order;
  return {
    register(handler: ScanHandler): () => void {
      const entry = { handler, order: counter++ };
      entries.push(entry);
      return () => { const i = entries.indexOf(entry); if (i >= 0) entries.splice(i, 1); };
    },
    hasModal: () => entries.some((e) => e.handler.modal),
    pick(overlayOpen: boolean): ScanHandler | undefined {
      const modal = entries.filter((e) => e.handler.modal).sort(rank)[0];
      if (modal) return modal.handler;
      return entries.filter((e) => !(overlayOpen && e.handler.blockOnOverlay !== false)).sort(rank)[0]?.handler;
    },
  };
}
