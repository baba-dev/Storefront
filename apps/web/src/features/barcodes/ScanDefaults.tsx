import { useLocation, useNavigate } from 'react-router';
import { useAnnounce } from '@storefront/ui';
import { useScanHandler } from '../../lib/scan/ScanProvider';
import { useResolveScan } from '../../lib/scan/useCatalogResolver';

/** Mounted in the app shell. A scan on a page that has no scan behaviour of its own opens that product; unknown codes offer linking. */
export function ScanDefaults() {
  const navigate = useNavigate();
  const location = useLocation();
  const announce = useAnnounce();
  const scan = useResolveScan({ onHit: (hit) => { announce(`Opening ${hit.product.name}.`); navigate(`/products?focus=${encodeURIComponent(hit.variant.id)}`); } });
  // Never on the register (it owns scanning, and a sale must not be left). Lowest priority: any page that registers its own handler wins, and typing in a field is never treated as a scan.
  useScanHandler({ priority: -1, onScan: (e) => { if (location.pathname.startsWith('/pos')) return; void scan(e.code); } });
  return null;
}
