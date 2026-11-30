import { useEffect, useRef } from 'react';
import { useToast } from '@storefront/ui';
import { useSession } from '../../state/session';
import { isOnline, useConnectivity } from '../../state/connectivity';
import { syncAllPending } from '../../state/sales-queue';
import { listPendingSales } from '../../lib/offline-db';
import { useQueryClient } from '@tanstack/react-query';

/**
 * Replays saved sales whenever connectivity returns (and periodically while online).
 * Results are always reported honestly: confirmed vs still pending vs conflict.
 */
export function useGlobalSync() {
  const { api, accountId, status } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const online = useConnectivity((s) => s.browserOnline && s.serviceReachable);
  const running = useRef(false);

  useEffect(() => {
    if (status !== 'ready') return;
    let cancelled = false;
    const run = async () => {
      if (running.current || !isOnline()) return;
      running.current = true;
      try {
        if ((await listPendingSales(accountId)).length === 0) return;
        const results = await syncAllPending(api, accountId);
        if (cancelled) return;
        const ok = results.filter((r) => r.outcome === 'confirmed').length;
        const conflicts = results.filter((r) => r.outcome === 'conflict').length;
        if (ok) { toast.show(`${ok} saved sale${ok === 1 ? '' : 's'} confirmed by the server.`); void qc.invalidateQueries({ queryKey: ['orders'] }); }
        if (conflicts) toast.show(`${conflicts} sale${conflicts === 1 ? '' : 's'} could not be accepted and need${conflicts === 1 ? 's' : ''} your review in the register.`, 'danger');
        if (results.some((r) => r.outcome === 'still_pending')) useConnectivity.getState().reportReachability(false);
      } finally { running.current = false; }
    };
    void run();
    const timer = window.setInterval(() => void run(), 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [api, accountId, status, online, toast, qc]);
}
