import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useLinkPrompt } from '../../lib/scan/link-store';
import { useScan, useScanHandler } from '../../lib/scan/ScanProvider';
import { useSession } from '../../state/session';
import { LinkSheet } from './LinkSheet';

/** Mounted once in the app shell: shows the link prompt, and replays a scan after "Create new product" returns. */
export function LinkHost() {
  const { current, pendingReplay, close, replaceCode, setReplay } = useLinkPrompt();
  const { can } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const { dispatch } = useScan();
  // While the sheet is open it owns scanning: another unknown code replaces the one being linked (rapid "Link mode").
  useScanHandler({ modal: true, enabled: current !== null, onScan: (e) => replaceCode(e.code) });
  useEffect(() => {
    if (pendingReplay && location.pathname === pendingReplay.path) { const { code } = pendingReplay; setReplay(null); window.setTimeout(() => dispatch(code, 'manual'), 250); }
  }, [pendingReplay, location.pathname, dispatch, setReplay]);
  if (!current || !can('catalog:write')) return null;
  return <LinkSheet key={current.code} code={current.code} onClose={close} onReplace={replaceCode}
    onLinked={(r) => { const cb = current.onLinked; close(); cb?.(r); }}
    onCreate={() => { const back = location.pathname + location.search; const code = current.code; close(); navigate(`/products?new=1&barcode=${encodeURIComponent(code)}&return=${encodeURIComponent(back)}`); }} />;
}
