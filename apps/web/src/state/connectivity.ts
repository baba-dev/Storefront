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
    // Browser "online" can remain true while the Worker/API is down. After an
    // unknown checkout response, probe the PUBLIC no-cookie health endpoint so
    // the app can safely recover without waiting for another browser event.
    // Only poll while service reachability is false; never replay payments here.
    let probing = false;
    const recover = async () => {
      const state=useConnectivity.getState();
      if(probing||!state.browserOnline||state.serviceReachable)return;
      probing=true;
      try {
        const response=await fetch('/api/health',{
          method:'GET',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(4000)
        });
        if(response.ok)useConnectivity.getState().reportReachability(true);
      } catch { /* still unavailable; retain pending journal without replay */ }
      finally {probing=false;}
    };
    const probe=window.setInterval(()=>void recover(),5000);
    return () => { window.clearInterval(probe);window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, [set]);
}
