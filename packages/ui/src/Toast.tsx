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
  const dismiss = useCallback((id: number) => setItems((cur) => cur.filter((t) => t.id !== id)), []);
  const show = useCallback((message: string, tone: ToastTone = 'neutral', options?: { action?: ToastAction }) => {
    const id = next.current++;
    setItems((cur) => [...cur.slice(-3), { id, message, tone, action: options?.action }]);
    // A toast that asks for a response stays until it is used or dismissed (WCAG 2.2.1: no time limit on actions).
    if (!options?.action) window.setTimeout(() => dismiss(id), tone === 'danger' ? 9000 : 5000);
  }, [dismiss]);
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="sf-toasts sf-no-print">
        {items.map((t) => (
          <div key={t.id} className={cn('sf-toast', t.tone === 'danger' && 'sf-toast-danger')} role={t.tone === 'danger' ? 'alert' : 'status'}>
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
