import { useCallback } from 'react';
import { Flashlight, X } from 'lucide-react';
import { Button, Dialog, IconButton, useAnnounce } from '@storefront/ui';
import { useCameraScan, type CameraState } from '../../lib/scan/camera/useCameraScan';
import type { ScanEngine } from '../../lib/scan/camera/engine';

const MESSAGES: Record<Exclude<CameraState, 'starting' | 'scanning'>, string> = {
  denied: 'Camera access is blocked. Allow the camera for this site in your browser settings, or type the code or use a barcode scanner instead.',
  'no-camera': 'No camera was found on this device. Type the code or use a barcode scanner instead.',
  insecure: 'Camera scanning needs a secure (HTTPS) connection. Type the code or use a barcode scanner instead.',
  stopped: 'The camera stopped working (it was unplugged, or access was withdrawn). Close this panel and open it again, or type the code instead.',
  engine: 'The barcode reader could not be loaded. Camera scanning needs one online visit to download it; connect once and try again, or type the code instead.',
  error: 'The camera could not be started. Close other apps using it and try again, or type the code instead.',
};

export function CameraScanner({ open, mode, onClose, onCode, makeEngine }: {
  open: boolean; mode: 'single' | 'continuous'; onClose(): void; onCode(code: string): void; makeEngine?: () => Promise<ScanEngine>;
}) {
  const announce = useAnnounce();
  const handle = useCallback((code: string) => {
    announce(`Scanned ${code}`);
    onCode(code);
    if (mode === 'single') onClose();
  }, [announce, onCode, onClose, mode]);
  const cam = useCameraScan({ active: open, mode, onCode: handle, makeEngine });
  if (!open) return null;

  const failed = cam.state !== 'starting' && cam.state !== 'scanning';
  const body = (
    <div className="sf-camera">
      {failed ? <p role="alert" className="sf-camera-msg">{MESSAGES[cam.state as keyof typeof MESSAGES]}</p> : (
        <>
          <video ref={cam.videoRef} className="sf-camera-video" playsInline muted aria-label="Camera preview" />
          <div className="sf-camera-aim" aria-hidden />
          <p className="sf-camera-hint" role="status">{cam.state === 'starting' ? 'Starting camera…' : 'Point the camera at a barcode. Hold steady.'}</p>
        </>
      )}
      {cam.torch.supported ? <Button variant="secondary" icon={<Flashlight size={16} aria-hidden />} aria-pressed={cam.torch.on} onClick={cam.torch.toggle}>{cam.torch.on ? 'Light off' : 'Light on'}</Button> : null}
    </div>
  );

  if (mode === 'single') {
    return <Dialog open onClose={onClose} title="Scan a barcode" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>{body}</Dialog>;
  }
  // Continuous mode is a NON-modal dock: an aria-modal dialog would silence the page's own scan handler.
  return (
    <aside role="dialog" aria-modal="false" aria-label="Camera scanner" className="sf-camera-dock sf-no-print">
      <div className="sf-camera-dock-head"><strong>Scanning</strong><IconButton label="Close camera" onClick={onClose}><X size={18} /></IconButton></div>
      {body}
    </aside>
  );
}
