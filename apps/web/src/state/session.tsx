import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { describeError, type FriendlyError } from '../lib/errors';
import { loadDemoApi, loadDemoControls, liveApi, setUnauthorizedHandler, DEMO_FLAG_KEY, type Api, type Me } from '../api';
import { cacheLastMe, DEMO_ACCOUNT_ID, listPendingSales, listPendingReturns, purgeOfflineAccount, readLastMe } from '../lib/offline-db';
import type { DemoSlug } from '../api/demo/profiles/types';
import { clearDemoLocalState, forgetConfirmedDemoShopOrders, forgetDemoShopOrders } from './demo-reset';
import { setDemoOutlet } from './demo-outlet';
import { hasPermission } from './permissions';
import type { Permission } from '@storefront/domain';
import { useConnectivity } from './connectivity';

export type SessionStatus = 'loading' | 'anonymous' | 'ready' | 'unavailable';
type Workspace = { storeId: string | null; registerId: string | null };
type SessionValue = {
  status: SessionStatus; api: Api; me: Me | null; mode: 'live' | 'demo'; error: FriendlyError | null;
  /** True when the app restarted offline and is using the last signed-in identity until the server can verify it. */
  offlineSession: boolean;
  accountId: string; organizationId: string;
  can: (p: Permission) => boolean;
  workspace: Workspace; setStore: (id: string) => void; setRegister: (id: string | null) => void;
  signIn: (body: { email: string; password: string }) => Promise<void>;
  signUp: (body: { name: string; email: string; password: string; organizationName: string; currency?: string }) => Promise<void>;
  switchWithPin: (userId: string, pin: string) => Promise<void>;
  enterDemo: (slug?: DemoSlug) => Promise<void>;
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
  const [offlineSession, setOfflineSession] = useState(false);
  const apiRef = useRef(api);
  apiRef.current = api;

  const accountId = api.mode === 'demo' ? DEMO_ACCOUNT_ID : me?.user.id ?? 'anonymous';
  const organizationId = me?.organization?.id ?? 'none';

  const adopt = useCallback((next: Me, nextApi: Api) => {
    setApi(nextApi); setMe(next); setError(null); setStatus('ready'); setOfflineSession(false);
    const acct = nextApi.mode === 'demo' ? DEMO_ACCOUNT_ID : next.user.id;
    const { csrfToken: _omit, ...safe } = next; void _omit;
    void cacheLastMe(nextApi.mode, acct, next.organization?.id ?? 'none', safe).catch(() => undefined);
    const saved = readWs(acct);
    const storeId = next.stores.find((s) => s.id === saved.storeId)?.id ?? next.stores[0]?.id ?? null;
    setWorkspace({ storeId, registerId: storeId === saved.storeId ? saved.registerId : null });
  }, []);

  const boot = useCallback(async () => {
    setStatus('loading');
    try {
      const wantsDemo = (() => { try { return sessionStorage.getItem(DEMO_FLAG_KEY) === '1'; } catch { return false; } })();
      const target = wantsDemo ? await loadDemoApi() : liveApi;
      setDemoOutlet(wantsDemo ? (await loadDemoControls()).profileSlug() : null);
      adopt(await target.me(), target);
      reportReachability(true);
    } catch (e) {
      const friendly = describeError(e);
      if (friendly.kind === 'offline') {
        // Restarted without a connection: keep the register usable from this device's last verified identity.
        const wantsDemo = (() => { try { return sessionStorage.getItem(DEMO_FLAG_KEY) === '1'; } catch { return false; } })();
        const cached = await readLastMe<Me>(wantsDemo ? 'demo' : 'live').catch(() => null);
        if (cached) {
          const target = wantsDemo ? await loadDemoApi() : liveApi;
          adopt(cached, target); setOfflineSession(true); reportReachability(false);
          return;
        }
      }
      setError(friendly);
      setMe(null);
      setStatus(friendly.kind === 'auth' ? 'anonymous' : friendly.kind === 'unavailable' || friendly.kind === 'offline' ? 'unavailable' : 'anonymous');
      if (friendly.kind === 'offline') reportReachability(false);
    }
  }, [adopt, reportReachability]);

  useEffect(() => { void boot(); }, [boot]);
  // Verify an offline-restored identity as soon as the server is reachable again (a 401 then signs the user out).
  // navigator.onLine can be true during an API outage. Wait for the health probe
  // rather than re-running authentication in a tight loop while offline.
  const reachable = useConnectivity((s) => s.browserOnline && s.serviceReachable);
  useEffect(() => { if (offlineSession && reachable) void boot(); }, [offlineSession, reachable, boot]);

  // A 401 from any authenticated request ends the session UI-side without touching local unsynced sales.
  useEffect(() => {
    setUnauthorizedHandler(() => { if (apiRef.current.mode === 'live') { setMe(null); setStatus('anonymous'); queryClient.clear(); } });
    return () => setUnauthorizedHandler(null);
  }, [queryClient]);

  // Keep the selected store valid when the store list changes (e.g. the onboarding wizard just created the first one).
  useEffect(() => {
    if (!me) return;
    setWorkspace((w) => (me.stores.some((s) => s.id === w.storeId) ? w : { storeId: me.stores[0]?.id ?? null, registerId: null }));
  }, [me]);

  useEffect(() => {
    if (!me) return;
    try { localStorage.setItem(wsKey(accountId), JSON.stringify(workspace)); } catch { /* ignore */ }
  }, [workspace, accountId, me]);

  const value = useMemo<SessionValue>(() => ({
    status, api, me, mode: api.mode, error, offlineSession, accountId, organizationId,
    can: (p) => hasPermission(me?.role ?? null, p),
    workspace,
    setStore: (id) => setWorkspace({ storeId: id, registerId: null }),
    setRegister: (id) => setWorkspace((w) => ({ ...w, registerId: id })),
    signIn: async (body) => { const next = await liveApi.login(body); queryClient.clear(); adopt(next, liveApi); },
    signUp: async (body) => { const next = await liveApi.register(body); queryClient.clear(); adopt(next, liveApi); },
    switchWithPin: async (userId, pin) => {
      const next = await apiRef.current.pinSwitch({ userId, pin });
      queryClient.clear();
      setMe(next);
    },
    enterDemo: async (slug = 'classic') => {
      const demo = await loadDemoApi();
      // Starting an outlet afresh discards its sandbox; shop orders already paid for lose their sale with it, open ones carry over.
      setDemoOutlet(slug);
      await forgetConfirmedDemoShopOrders();
      await (await loadDemoControls()).loadProfile(slug);
      await clearDemoLocalState();
      try { sessionStorage.setItem(DEMO_FLAG_KEY, '1'); } catch { /* ignore */ }
      queryClient.clear();
      adopt(await demo.me(), demo);
    },
    signOut: async (opts) => {
      const acct = accountId;
      const unsynced = (await listPendingSales(acct)).length + (apiRef.current.mode==='live'?(await listPendingReturns(acct)).length:0);
      // Real money obligations must never be erased by a logout option.
      // Demo fixtures can still be explicitly discarded.
      if (unsynced > 0 && (apiRef.current.mode === 'live' || !opts?.discardUnsynced))
        return { blocked: unsynced };
      try { await apiRef.current.logout(); } catch { /* server session may already be gone; local cleanup still proceeds */ }
      await forgetDemoShopOrders();
      setDemoOutlet(null);
      await purgeOfflineAccount(acct);
      try { localStorage.removeItem(wsKey(acct)); sessionStorage.removeItem(DEMO_FLAG_KEY); sessionStorage.removeItem('storefront-demo-db-v1'); } catch { /* ignore */ }
      queryClient.clear();
      setMe(null); setApi(liveApi); setStatus('anonymous'); setWorkspace({ storeId: null, registerId: null });
      return { blocked: 0 };
    },
    refresh: async () => { const next = await apiRef.current.me(); setMe(next); },
    reload: () => { void boot(); },
  }), [status, api, me, error, offlineSession, accountId, organizationId, workspace, queryClient, adopt, boot]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
