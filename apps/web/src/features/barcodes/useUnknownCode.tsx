import { useCallback } from 'react';
import { useAnnounce, useToast } from '@storefront/ui';
import { useLinkPrompt } from '../../lib/scan/link-store';
import { registerOverlayOpen } from '../register/interaction';
import { useConnectivity } from '../../state/connectivity';
import { useSession } from '../../state/session';

/** The link sheet is still in the page for a moment while it closes, and any open dialog makes scan handlers ignore input, so wait for it (about a second at most). */
function afterOverlayClears(run: () => void) {
  let tries = 0;
  const tick = () => { if (!registerOverlayOpen() || ++tries > 20) run(); else window.setTimeout(tick, 50); };
  window.setTimeout(tick, 0);
}

/**
 * Reports a code that is not in the catalog WITHOUT interrupting what the user is doing: a toast, with a
 * "Link…" action for people who may write the catalog. `replay` runs once the code has been linked.
 */
export function useUnknownCode(replay: (code: string) => void) {
  const toast = useToast();
  const announce = useAnnounce();
  const { can } = useSession();
  const online = useConnectivity((s) => s.browserOnline && s.serviceReachable);
  const canLink = can('catalog:write') && online;
  return useCallback((code: string, message: string) => {
    if (canLink) {
      const origin = window.location.pathname;
      // Only replay where the scan came from: after navigating away the replay would hit a different screen's handler.
      const onLinked = () => afterOverlayClears(() => { if (window.location.pathname === origin) replay(code); });
      toast.show(message, 'danger', { action: { label: 'Link…', onClick: () => useLinkPrompt.getState().open({ code, onLinked }) } });
      announce(`${message} Use Link to attach it to a product.`, true);
      return;
    }
    const text = can('catalog:write') ? message : `${message} Ask a manager to link it.`;
    toast.show(text, 'danger'); announce(text, true);
  }, [canLink, can, toast, announce, replay]);
}
