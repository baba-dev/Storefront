import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleAlert, Info, X } from 'lucide-react';
import { cn } from './cn';

export type ToastTone = 'neutral' | 'danger';
export type ToastAction = { label: string; onClick: () => void };
type ToastItem = { id: number; message: string; tone: ToastTone; action?: ToastAction };
type ToastApi = { show: (message: string, tone?: ToastTone, options?: { action?: ToastAction }) => void };
const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const timers = useRef(new Map<number, { handle: number; ms: number }>());
  const dismiss = useCallback((id: number) => {
    const t = timers.current.get(id); if (t) window.clearTimeout(t.handle); timers.current.delete(id);
    setItems((cur) => cur.filter((x) => x.id !== id));
  }, []);
  const arm = useCallback((id: number, ms: number) => {
    const old = timers.current.get(id); if (old) window.clearTimeout(old.handle);
    timers.current.set(id, { ms, handle: window.setTimeout(() => dismiss(id), ms) });
  }, [dismiss]);
  // Hovering or focusing a toast pauses its timer (WCAG 2.2.1: people who need more time can have it); leaving restarts it.
  const pause = useCallback((id: number) => { const t = timers.current.get(id); if (t) { window.clearTimeout(t.handle); timers.current.set(id, { ...t, handle: 0 }); } }, []);
  const resume = useCallback((id: number) => { const t = timers.current.get(id); if (t && t.handle === 0) arm(id, t.ms); }, [arm]);
  const show = useCallback((message: string, tone: ToastTone = 'neutral', options?: { action?: ToastAction }) => {
    const id = next.current++;
    setItems((cur) => [...cur.slice(-3), { id, message, tone, action: options?.action }]);
    arm(id, options?.action ? 15000 : tone === 'danger' ? 9000 : 5000);
  }, [arm]);
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="sf-toasts sf-no-print">
        {items.map((t) => (
          <div key={t.id} className={cn('sf-toast', t.tone === 'danger' && 'sf-toast-danger')} role={t.tone === 'danger' ? 'alert' : 'status'}
            onMouseEnter={() => pause(t.id)} onMouseLeave={() => resume(t.id)} onFocus={() => pause(t.id)} onBlur={() => resume(t.id)}>
            {t.tone === 'danger' ? <CircleAlert size={18} aria-hidden /> : <Info size={18} aria-hidden />}
            <span style={{ flex: 1 }}>{t.message}</span>
            {t.action ? <button type="button" className="sf-toast-action" onClick={() => { const run = t.action!.onClick; dismiss(t.id); run(); }}>{t.action.label}</button> : null}
            <button type="button" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}><X size={16} /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
