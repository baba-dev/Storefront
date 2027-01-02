import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react';
import type { CodeInfo } from '../../lib/scan/classify';

const ICON = { ok: CircleCheck, warn: TriangleAlert, error: CircleAlert } as const;

/** Status of a barcode as text plus icon (colour is never the only signal). */
export function CodeChip({ info }: { info: CodeInfo }) {
  const Icon = ICON[info.severity];
  return (
    <span className={`sf-badge sf-badge-${info.severity === 'ok' ? 'success' : info.severity === 'warn' ? 'warn' : 'danger'}`} title={info.message}>
      <Icon size={14} aria-hidden /> <span>{info.label}</span>
    </span>
  );
}
