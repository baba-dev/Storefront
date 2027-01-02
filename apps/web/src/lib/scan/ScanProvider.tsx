import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInRouterContext, useLocation } from 'react-router';
import { useAnnounce, useToast } from '@storefront/ui';
import { isRegisterEditable, registerOverlayOpen } from '../../features/register/interaction';
import { createDuplicateGuard } from './duplicate-guard';
import { createHandlerStack, type ScanEvent, type ScanHandler, type ScanSource } from './handler-stack';
import { normaliseScan } from './normalise';
import { attachWedge } from './wedge';
import { warmCameraEngine } from './camera/default-engine';
import { CameraScanner } from '../../components/scan/CameraScanner';

export type { ScanEvent, ScanSource } from './handler-stack';

type ScanApi = {
  dispatch(raw: string, source: ScanSource): void;
  openCamera(mode: 'single' | 'continuous', onCode?: (code: string) => void): void;
  cameraSupported: boolean;
};
type Internal = ScanApi & { register(h: ScanHandler): () => void };
type CameraRequest = { mode: 'single' | 'continuous'; onCode?: (code: string) => void };
const cameraAvailable = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof window !== 'undefined' && window.isSecureContext;

/** Closes the camera when the page changes: a live stream must never outlive the screen that asked for it. */
function CloseOnNavigate({ onNavigate }: { onNavigate: () => void }) {
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } onNavigate(); }, [pathname, onNavigate]);
  return null;
}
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

  const [camera, setCamera] = useState<CameraRequest | null>(null);
  const closeCamera = useCallback(() => setCamera(null), []);
  const openCamera = useCallback((mode: 'single' | 'continuous', onCode?: (code: string) => void) => setCamera({ mode, onCode }), []);
  const inRouter = useInRouterContext();
  const supported = cameraAvailable();
  useEffect(() => {
    if (!supported) return;
    const w = window as { requestIdleCallback?: (cb: () => void) => number; cancelIdleCallback?: (h: number) => void };
    // Cancelled on unmount: a warm-up that fires after the page (or a test environment) is gone must not touch `window`.
    if (w.requestIdleCallback) { const h = w.requestIdleCallback(warmCameraEngine); return () => w.cancelIdleCallback?.(h); }
    const t = window.setTimeout(warmCameraEngine, 3000);
    return () => window.clearTimeout(t);
  }, [supported]);

  const value = useMemo<Internal>(() => ({ dispatch, register: stack.register, cameraSupported: supported, openCamera }), [dispatch, stack, supported, openCamera]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {inRouter ? <CloseOnNavigate onNavigate={closeCamera} /> : null}
      <CameraScanner open={camera !== null} mode={camera?.mode ?? 'single'} onClose={closeCamera} onCode={(code) => (camera?.onCode ?? ((c: string) => dispatch(c, 'camera')))(code)} />
    </Ctx.Provider>
  );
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
