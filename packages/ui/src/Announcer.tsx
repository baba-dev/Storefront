import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

type Announce = (message: string, assertive?: boolean) => void;
const AnnouncerContext = createContext<Announce>(() => undefined);

/** Screen-reader live region. Messages are re-announced even when identical. */
export function AnnouncerProvider({ children }: { children: ReactNode }) {
  const [polite, setPolite] = useState('');
  const [assertive, setAssertive] = useState('');
  const announce = useCallback<Announce>((message, isAssertive) => {
    const set = isAssertive ? setAssertive : setPolite;
    set('');
    window.setTimeout(() => set(message), 30);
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
