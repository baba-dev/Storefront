import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type Announce = (message: string, assertive?: boolean) => void;
const AnnouncerContext = createContext<Announce>(() => undefined);

/** Screen-reader live region. Messages are re-announced even when identical. */
export function AnnouncerProvider({ children }: { children: ReactNode }) {
  const [polite, setPolite] = useState('');
  const [assertive, setAssertive] = useState('');
  const pending = useRef(new Set<number>());
  useEffect(() => {
    const timers = pending.current;
    return () => {
      timers.forEach(id => window.clearTimeout(id));
      timers.clear();
    };
  }, []);
  const announce = useCallback<Announce>((message, isAssertive) => {
    const set = isAssertive ? setAssertive : setPolite;
    set('');
    const id = window.setTimeout(() => {
      pending.current.delete(id);
      set(message);
    }, 30);
    pending.current.add(id);
  }, []);
  return (
    <AnnouncerContext.Provider value={announce}>
      {children}
      <div className="sf-sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="announcer-polite">{polite}</div>
      <div className="sf-sr-only" role="alert" aria-live="assertive" aria-atomic="true" data-testid="announcer-assertive">{assertive}</div>
    </AnnouncerContext.Provider>
  );
}
export const useAnnounce = (): Announce => useContext(AnnouncerContext);
