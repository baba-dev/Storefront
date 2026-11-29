import { create } from 'zustand';
import { useEffect } from 'react';

/** `browserOnline` mirrors navigator.onLine; `serviceReachable` flips when real requests fail. */
type Conn = { browserOnline: boolean; serviceReachable: boolean; setBrowserOnline: (v: boolean) => void; reportReachability: (ok: boolean) => void };
export const useConnectivity = create<Conn>((set) => ({
  browserOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
  serviceReachable: true,
  setBrowserOnline: (browserOnline) => set(browserOnline ? { browserOnline, serviceReachable: true } : { browserOnline, serviceReachable: false }),
  reportReachability: (serviceReachable) => set({ serviceReachable }),
}));
export const isOnline = (): boolean => { const s = useConnectivity.getState(); return s.browserOnline && s.serviceReachable; };

export function useConnectivityListeners() {
  const set = useConnectivity((s) => s.setBrowserOnline);
  useEffect(() => {
    const on = () => set(true); const off = () => set(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    set(navigator.onLine);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, [set]);
}
