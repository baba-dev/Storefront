import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCameraScan } from './useCameraScan';
import type { ScanEngine } from './engine';

type Track = { stop: ReturnType<typeof vi.fn>; getCapabilities?: () => { torch?: boolean }; applyConstraints?: ReturnType<typeof vi.fn> };
let tracks: Track[] = [];
const stream = () => { const t: Track = { stop: vi.fn() }; tracks.push(t); return { getTracks: () => [t], getVideoTracks: () => [t] }; };
const setMedia = (fn: () => Promise<unknown>) => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(fn) } });
const engineOf = (read: () => string | null): (() => Promise<ScanEngine>) => async () => ({ detect: async () => read(), dispose: vi.fn() });

let state = ''; const onCode = vi.fn();
function Harness({ active = true, mode, make }: { active?: boolean; mode: 'single' | 'continuous'; make: () => Promise<ScanEngine> }) {
  const cam = useCameraScan({ active, mode, onCode, makeEngine: make });
  state = cam.state;
  return <video ref={cam.videoRef} />;
}
const flush = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers(); tracks = []; onCode.mockReset(); state = '';
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
  setMedia(async () => stream());
});
afterEach(() => { vi.useRealTimers(); });

describe('useCameraScan', () => {
  it('single mode: confirms a code once, reports it and stops every track', async () => {
    render(<Harness mode="single" make={engineOf(() => 'A1B2C3')} />);
    await flush(5000);
    expect(onCode).toHaveBeenCalledTimes(1); expect(onCode).toHaveBeenCalledWith('A1B2C3');
    expect(tracks.length).toBeGreaterThan(0); tracks.forEach((t) => expect(t.stop).toHaveBeenCalled());
  });
  it('continuous mode: the same code is re-armed no sooner than every 1500 ms', async () => {
    const times: number[] = []; onCode.mockImplementation(() => times.push(Date.now()));
    render(<Harness mode="continuous" make={engineOf(() => 'A1B2C3')} />);
    await flush(5000);
    expect(times.length).toBeGreaterThanOrEqual(3); expect(times.length).toBeLessThanOrEqual(4);
    for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(1500);
  });
  it('different codes are not suppressed by the 1500 ms re-arm', async () => {
    let n = 0; const seq = ['A', 'A', 'B', 'B']; const read = () => seq[Math.min(n++, seq.length - 1)]!;
    render(<Harness mode="continuous" make={engineOf(read)} />);
    await flush(1000);
    expect(onCode.mock.calls.map((c) => c[0]).slice(0, 2)).toEqual(['A', 'B']);
  });
  it.each([['NotAllowedError', 'denied'], ['NotFoundError', 'no-camera'], ['OverconstrainedError', 'error']])('%s → %s', async (name, expected) => {
    setMedia(async () => { throw Object.assign(new Error(name), { name }); });
    render(<Harness mode="single" make={engineOf(() => null)} />);
    await flush(100);
    expect(state).toBe(expected);
  });
  it('leaves the scanning state when the camera track ends (unplugged or permission revoked)', async () => {
    let onEnded: (() => void) | undefined;
    setMedia(async () => {
      const t = { stop: vi.fn(), addEventListener: (type: string, fn: () => void) => { if (type === 'ended') onEnded = fn; } };
      return { getTracks: () => [t], getVideoTracks: () => [t] };
    });
    render(<Harness mode="continuous" make={engineOf(() => null)} />);
    await flush(500);
    expect(state).toBe('scanning');
    await act(async () => { onEnded?.(); });
    expect(state).toBe('stopped');
  });
  it('reports a scanner-engine load failure separately from a camera failure', async () => {
    render(<Harness mode="single" make={async () => { throw new Error('offline'); }} />);
    await flush(200);
    expect(state).toBe('engine');
  });
  it('does not even ask for a stream on an insecure origin', async () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
    render(<Harness mode="single" make={engineOf(() => null)} />);
    await flush(100);
    expect(state).toBe('insecure'); expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });
  it('stops the stream when the tab is hidden and on unmount', async () => {
    const { unmount } = render(<Harness mode="continuous" make={engineOf(() => null)} />);
    await flush(300);
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    tracks.forEach((t) => expect(t.stop).toHaveBeenCalled());
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    const before = tracks.length; unmount(); await flush(100);
    tracks.slice(before - 1).forEach((t) => expect(t.stop).toHaveBeenCalled());
  });
  it('does nothing while inactive', async () => {
    render(<Harness active={false} mode="single" make={engineOf(() => 'X')} />);
    await flush(1000);
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  });
});
