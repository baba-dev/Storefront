import { ScanLine } from 'lucide-react';
import { Button, Field, Input } from '@storefront/ui';
import { normaliseScan } from '../../lib/scan/normalise';
import { useScan } from '../../lib/scan/ScanProvider';

/** A text field that also accepts a keyboard-scanner Enter and a one-shot camera scan. Never rewrites typed text except on commit. */
export function ScanInput({ label, value, onChange, onCommit, disabled, camera = true, hint, error, required, 'aria-describedby': describedBy }: {
  label: string; value: string; onChange(v: string): void; onCommit?(v: string): void; disabled?: boolean; camera?: boolean;
  hint?: React.ReactNode; error?: string | null; required?: boolean; 'aria-describedby'?: string;
}) {
  const { cameraSupported, openCamera } = useScan();
  const commit = (raw: string) => {
    const n = normaliseScan(raw);
    if (!n.ok) return;
    onChange(n.code);
    onCommit?.(n.code);
  };
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <Field label={label} hint={hint} error={error} required={required}>
          <Input value={value} disabled={disabled} inputMode="text" autoComplete="off" spellCheck={false} aria-describedby={describedBy}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commit(value); } }} />
        </Field>
      </div>
      {camera && cameraSupported ? (
        <Button type="button" variant="secondary" disabled={disabled} icon={<ScanLine size={16} aria-hidden />} aria-label={`Scan ${label.toLowerCase()} with camera`} onClick={() => openCamera('single', commit)}>Scan</Button>
      ) : null}
    </div>
  );
}
