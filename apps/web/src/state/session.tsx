import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { describeError, type FriendlyError } from '../lib/errors';
import { loadDemoApi, liveApi, setUnauthorizedHandler, DEMO_FLAG_KEY, type Api, type Me } from '../api';
import { DEMO_ACCOUNT_ID, listPendingSales, purgeOfflineAccount } from '../lib/offline-db';
import { hasPermission } from './permissions';
import type { Permission } from '@storefront/domain';
import { useConnectivity } from './connectivity';

export type SessionStatus = 'loading' | 'anonymous' | 'ready' | 'unavailable';
type Workspace = { storeId: string | null; registerId: string | null };
type SessionValue = {
  status: SessionStatus; api: Api; me: Me | null; mode: 'live' | 'demo'; error: FriendlyError | null;
  accountId: string; organizationId: string;
  can: (p: Permission) => boolean;
  workspace: Workspace; setStore: (id: string) => void; setRegister: (id: string | null) => void;
  signIn: (body: { email: string; password: string }) => Promise<void>;
  signUp: (body: { name: string; email: string; password: string; organizationName: string }) => Promise<void>;
  enterDemo: () => Promise<void>;
  signOut: (opts?: { discardUnsynced?: boolean }) => Promise<{ blocked: number }>;
  refresh: () => Promise<void>;
  reload: () => void;
};
const Ctx = createContext<SessionValue | null>(null);
export const useSession = (): SessionValue => { const v = useContext(Ctx); if (!v) throw new Error('useSession outside SessionProvider'); return v; };
export const useApi = (): Api => useSession().api;

const wsKey = (accountId: string) => `storefront-ws:${accountId}`;
function readWs(accountId: string): Workspace {
  try { const raw = localStorage.getItem(wsKey(accountId)); if (raw) return JSON.parse(raw) as Workspace; } catch { /* ignore */ }
  return { storeId: null, registerId: null };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const reportReachability = useConnectivity((s) => s.reportReachability);
  const [api, setApi] = useState<Api>(liveApi);
  const [me, setMe] = useState<Me | null>(null);
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [error, setError] = useState<FriendlyError | null>(null);
  const [workspace, setWorkspace] = useState<Workspace>({ storeId: null, registerId: null });
  const apiRef = useRef(api);
  apiRef.current = api;

  const accountId = api.mode === 'demo' ? DEMO_ACCOUNT_ID : me?.user.id ?? 'anonymous';
  const organizationId = me?.organization?.id ?? 'none';

  const adopt = useCallback((next: Me, nextApi: Api) => {
    setApi(nextApi); setMe(next); setError(null); setStatus('ready');
    const acct = nextApi.mode === 'demo' ? DEMO_ACCOUNT_ID : next.user.id;
    const saved = readWs(acct);
    const storeId = next.stores.find((s) => s.id === saved.storeId)?.id ?? next.stores[0]?.id ?? null;
    setWorkspace({ storeId, registerId: storeId === saved.storeId ? saved.registerId : null });
  }, []);

  const boot = useCallback(async () => {
    setStatus('loading');
    try {
      const wantsDemo = (() => { try { return sessionStorage.getItem(DEMO_FLAG_KEY) === '1'; } catch { return false; } })();
      const target = wantsDemo ? await loadDemoApi() : liveApi;
      adopt(await target.me(), target);
      reportReachability(true);
    } catch (e) {
      const friendly = describeError(e);
      setError(friendly);
      setMe(null);
      setStatus(friendly.kind === 'auth' ? 'anonymous' : friendly.kind === 'unavailable' || friendly.kind === 'offline' ? 'unavailable' : 'anonymous');
      if (friendly.kind === 'offline') reportReachability(false);
    }
  }, [adopt, reportReachability]);

  useEffect(() => { void boot(); }, [boot]);

  // A 401 from any authenticated request ends the session UI-side without touching local unsynced sales.
  useEffect(() => {
    setUnauthorizedHandler(() => { if (apiRef.current.mode === 'live') { setMe(null); setStatus('anonymous'); queryClient.clear(); } });
    return () => setUnauthorizedHandler(null);
  }, [queryClient]);

  useEffect(() => {
    if (!me) return;
    try { localStorage.setItem(wsKey(accountId), JSON.stringify(workspace)); } catch { /* ignore */ }
  }, [workspace, accountId, me]);

  const value = useMemo<SessionValue>(() => ({
    status, api, me, mode: api.mode, error, accountId, organizationId,
    can: (p) => hasPermission(me?.role ?? null, p),
    workspace,
    setStore: (id) => setWorkspace({ storeId: id, registerId: null }),
    setRegister: (id) => setWorkspace((w) => ({ ...w, registerId: id })),
    signIn: async (body) => { const next = await liveApi.login(body); queryClient.clear(); adopt(next, liveApi); },
    signUp: async (body) => { const next = await liveApi.register(body); queryClient.clear(); adopt(next, liveApi); },
    enterDemo: async () => {
      const demo = await loadDemoApi();
      try { sessionStorage.setItem(DEMO_FLAG_KEY, '1'); } catch { /* ignore */ }
      queryClient.clear();
      adopt(await demo.me(), demo);
    },
    signOut: async (opts) => {
      const acct = accountId;
      const unsynced = (await listPendingSales(acct)).length;
      if (unsynced > 0 && !opts?.discardUnsynced) return { blocked: unsynced };
      try { await apiRef.current.logout(); } catch { /* server session may already be gone; local cleanup still proceeds */ }
      await purgeOfflineAccount(acct);
      try { localStorage.removeItem(wsKey(acct)); sessionStorage.removeItem(DEMO_FLAG_KEY); sessionStorage.removeItem('storefront-demo-db-v1'); } catch { /* ignore */ }
      queryClient.clear();
      setMe(null); setApi(liveApi); setStatus('anonymous'); setWorkspace({ storeId: null, registerId: null });
      return { blocked: 0 };
    },
    refresh: async () => { const next = await apiRef.current.me(); setMe(next); },
    reload: () => { void boot(); },
  }), [status, api, me, error, accountId, organizationId, workspace, queryClient, adopt, boot]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
