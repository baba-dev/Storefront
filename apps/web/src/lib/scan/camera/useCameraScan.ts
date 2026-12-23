import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { createReadConfirmer } from './confirm-reads';
import { makeDefaultEngine } from './default-engine';
import type { ScanEngine } from './engine';

export type CameraState = 'starting' | 'scanning' | 'denied' | 'no-camera' | 'insecure' | 'error' | 'stopped' | 'engine';
const LOOP_MS = 100;
const REARM_MS = 1500;

/** Owns the camera stream and the detection loop. Frames are processed on this device only. */
export function useCameraScan({ active, mode, onCode, makeEngine = makeDefaultEngine }: {
  active: boolean; mode: 'single' | 'continuous'; onCode: (code: string) => void; makeEngine?: () => Promise<ScanEngine>;
}): { videoRef: RefObject<HTMLVideoElement | null>; state: CameraState; torch: { supported: boolean; on: boolean; toggle(): void } } {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const onCodeRef = useRef(onCode); onCodeRef.current = onCode;
  const makeRef = useRef(makeEngine); makeRef.current = makeEngine;
  const [state, setState] = useState<CameraState>('starting');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || !document.hidden);

  useEffect(() => {
    const onVisibility = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (!active || !visible) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stream: MediaStream | undefined;
    let engine: ScanEngine | undefined;
    const stop = () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      engine?.dispose();
      trackRef.current = null;
      setTorchOn(false); setTorchSupported(false);
      if (videoRef.current) videoRef.current.srcObject = null;
    };
    void (async () => {
      setState('starting');
      if (!window.isSecureContext) { setState('insecure'); return; }
      if (!navigator.mediaDevices?.getUserMedia) { setState('no-camera'); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      } catch (e) {
        if (cancelled) return;
        const name = (e as { name?: string }).name;
        setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' || name === 'DevicesNotFoundError' ? 'no-camera' : 'error');
        return;
      }
      if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
      const track = stream.getVideoTracks()[0];
      trackRef.current = track ?? null;
      track?.addEventListener?.('ended', () => { if (!cancelled) { stop(); setState('stopped'); } });
      setTorchSupported(Boolean((track?.getCapabilities?.() as { torch?: boolean } | undefined)?.torch));
      const video = videoRef.current;
      if (video) { video.srcObject = stream; video.muted = true; await Promise.resolve(video.play()).catch(() => undefined); }
      try { engine = await makeRef.current(); } catch { if (!cancelled) { stop(); setState('engine'); } return; }
      if (cancelled) { engine.dispose(); return; }
      setState('scanning');
      const confirm = createReadConfirmer();
      let lastCode = ''; let lastAt = -Infinity;
      const tick = async () => {
        if (cancelled) return;
        let raw: string | null = null;
        try { raw = video ? await engine!.detect(video) : null; } catch { raw = null; }
        if (cancelled) return;
        const code = confirm(raw);
        if (code) {
          const now = Date.now();
          if (!(mode === 'continuous' && code === lastCode && now - lastAt < REARM_MS)) {
            lastCode = code; lastAt = now;
            onCodeRef.current(code);
            if (mode === 'single') { stop(); return; }
          }
        }
        timer = setTimeout(() => void tick(), LOOP_MS);
      };
      timer = setTimeout(() => void tick(), LOOP_MS);
    })();
    return stop;
  }, [active, visible, mode]);

  const toggle = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const next = !torchOn;
    void track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] }).then(() => setTorchOn(next)).catch(() => undefined);
  }, [torchOn]);

  return { videoRef, state, torch: { supported: torchSupported, on: torchOn, toggle } };
}
