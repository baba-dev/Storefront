import { ScanLine } from 'lucide-react';
import { useState } from 'react';
import { Button, Field, Input } from '@storefront/ui';
import { normaliseScan } from '../../lib/scan/normalise';
import { useScan } from '../../lib/scan/ScanProvider';

/** A text field that also accepts a keyboard-scanner Enter and a one-shot camera scan. Never rewrites typed text except on commit. */
export function ScanInput({ label, value, onChange, onCommit, disabled, camera = true, hint, error, required, 'aria-describedby': describedBy }: {
  label: string; value: string; onChange(v: string): void; onCommit?(v: string): void; disabled?: boolean; camera?: boolean;
  hint?: React.ReactNode; error?: string | null; required?: boolean; 'aria-describedby'?: string;
}) {
  const { cameraSupported, openCamera } = useScan();
  const [rejected, setRejected] = useState<string | null>(null);
  const commit = (raw: string) => {
    const n = normaliseScan(raw);
    if (!n.ok) {
      if (n.reason === 'too-long') setRejected('That code is too long to be a barcode (80 characters at most).');
      else if (n.reason === 'non-ascii') setRejected('Barcodes use plain letters, digits and symbols only. Check the code and try again.');
      return;
    }
    setRejected(null);
    onChange(n.code);
    onCommit?.(n.code);
  };
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <Field label={label} hint={hint} error={error ?? rejected} required={required}>
          <Input value={value} disabled={disabled} inputMode="text" autoComplete="off" spellCheck={false} aria-describedby={describedBy}
            onChange={(e) => { setRejected(null); onChange(e.target.value); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commit(value); } }} />
        </Field>
      </div>
      {camera && cameraSupported ? (
        <Button type="button" variant="secondary" disabled={disabled} icon={<ScanLine size={16} aria-hidden />} aria-label={`Scan ${label.toLowerCase()} with camera`} onClick={() => openCamera('single', commit)}>Scan</Button>
      ) : null}
    </div>
  );
}
