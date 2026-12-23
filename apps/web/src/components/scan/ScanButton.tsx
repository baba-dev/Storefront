import { ScanLine } from 'lucide-react';
import { IconButton } from '@storefront/ui';
import { useScan } from '../../lib/scan/ScanProvider';

/** Top-bar entry to camera scanning. Renders nothing where the camera is unavailable (insecure origin, no camera API). */
export function ScanButton() {
  const { cameraSupported, openCamera } = useScan();
  if (!cameraSupported) return null;
  return <IconButton label="Scan with camera" onClick={() => openCamera('continuous')}><ScanLine size={20} /></IconButton>;
}
