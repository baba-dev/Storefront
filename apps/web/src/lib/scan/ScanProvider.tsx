import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, type ReactNode } from 'react';
import { useAnnounce, useToast } from '@storefront/ui';
import { isRegisterEditable, registerOverlayOpen } from '../../features/register/interaction';
import { createDuplicateGuard } from './duplicate-guard';
import { createHandlerStack, type ScanEvent, type ScanHandler, type ScanSource } from './handler-stack';
import { normaliseScan } from './normalise';
import { attachWedge } from './wedge';

export type { ScanEvent, ScanSource } from './handler-stack';

type ScanApi = {
  dispatch(raw: string, source: ScanSource): void;
  openCamera(mode: 'single' | 'continuous', onCode?: (code: string) => void): void;
  cameraSupported: boolean;
};
type Internal = ScanApi & { register(h: ScanHandler): () => void };
const Ctx = createContext<Internal | null>(null);

export function ScanProvider({ children, defaultHandler }: { children: ReactNode; defaultHandler?: (e: ScanEvent) => void }) {
  const toast = useToast();
  const announce = useAnnounce();
  const stack = useRef(createHandlerStack()).current;
  const guard = useRef(createDuplicateGuard()).current;
  const fallback = useRef(defaultHandler);
  fallback.current = defaultHandler;

  const dispatch = useCallback((raw: string, source: ScanSource) => {
    const n = normaliseScan(raw);
    if (!n.ok) { toast.show("Couldn't read that code. Try again.", 'danger'); announce("Couldn't read that code", true); return; }
    if (guard(n.code, performance.now(), source)) return;
    const overlay = registerOverlayOpen();
    const handler = stack.pick(overlay);
    if (handler) { handler.onScan({ code: n.code, source }); return; }
    if (!overlay) fallback.current?.({ code: n.code, source }); // a dialog without a handler silences the scanner
  }, [stack, guard, toast, announce]);

  useEffect(() => attachWedge({ onCode: (c) => dispatch(c, 'wedge'), isBlocked: (e) => isRegisterEditable(e.target) }), [dispatch]);

  const value = useMemo<Internal>(() => ({
    dispatch, register: stack.register, cameraSupported: false,
    openCamera: () => undefined, // replaced by the camera host in the camera task
  }), [dispatch, stack]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function useCtx(): Internal {
  const v = useContext(Ctx);
  if (!v) throw new Error('Scan hooks must be used inside ScanProvider');
  return v;
}

export const useScan = (): ScanApi => { const { dispatch, openCamera, cameraSupported } = useCtx(); return useMemo(() => ({ dispatch, openCamera, cameraSupported }), [dispatch, openCamera, cameraSupported]); };

/** Registers a page-level scan handler for as long as the component is mounted and `enabled`. */
export function useScanHandler(h: Omit<ScanHandler, 'id'> & { enabled?: boolean }): void {
  const { register } = useCtx();
  const id = useId();
  const latest = useRef(h.onScan);
  latest.current = h.onScan;
  const enabled = h.enabled !== false;
  useEffect(() => {
    if (!enabled) return;
    return register({ id, modal: h.modal, priority: h.priority, blockOnOverlay: h.blockOnOverlay, onScan: (e) => latest.current(e) });
  }, [register, id, enabled, h.modal, h.priority, h.blockOnOverlay]);
}
