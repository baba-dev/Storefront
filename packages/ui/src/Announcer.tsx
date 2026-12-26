import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

type Announce = (message: string, assertive?: boolean) => void;
const AnnouncerContext = createContext<Announce>(() => undefined);

/** Screen-reader live region. Messages are re-announced even when identical. */
export function AnnouncerProvider({ children }: { children: ReactNode }) {
  const [polite, setPolite] = useState('');
  const [assertive, setAssertive] = useState('');
  const timers = useRef(new Set<number>());
  // A pending announcement must not fire after the provider unmounts (it would touch a torn-down window in tests).
  useEffect(() => {
    const pending = timers.current;
    return () => { for (const t of pending) window.clearTimeout(t); pending.clear(); };
  }, []);
  const announce = useCallback<Announce>((message, isAssertive) => {
    const set = isAssertive ? setAssertive : setPolite;
    set('');
    const id = window.setTimeout(() => { timers.current.delete(id); set(message); }, 30);
    timers.current.add(id);
  }, []);
  const value = useMemo(() => announce, [announce]);
  return (
    <AnnouncerContext.Provider value={value}>
      {children}
      <div className="sf-sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="announcer-polite">{polite}</div>
      <div className="sf-sr-only" role="alert" aria-live="assertive" aria-atomic="true" data-testid="announcer-assertive">{assertive}</div>
    </AnnouncerContext.Provider>
  );
}
export const useAnnounce = (): Announce => useContext(AnnouncerContext);
