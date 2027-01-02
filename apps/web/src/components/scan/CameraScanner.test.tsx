import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider } from '@storefront/ui';
import { CameraScanner } from './CameraScanner';
import type { ScanEngine } from '../../lib/scan/camera/engine';

const engineOf = (read: () => string | null) => async (): Promise<ScanEngine> => ({ detect: async () => read(), dispose: vi.fn() });
const setMedia = (fn: () => Promise<unknown>) => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(fn) } });
const okStream = async () => ({ getTracks: () => [{ stop: vi.fn() }], getVideoTracks: () => [{ stop: vi.fn() }] });
const flush = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const ui = (p: Partial<React.ComponentProps<typeof CameraScanner>> & { make?: () => Promise<ScanEngine> }) => (
  <AnnouncerProvider><CameraScanner open mode="single" onClose={vi.fn()} onCode={vi.fn()} makeEngine={p.make ?? engineOf(() => null)} {...p} /></AnnouncerProvider>);

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true }); HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined); setMedia(okStream); });
afterEach(() => vi.useRealTimers());

describe('CameraScanner', () => {
  it('single mode is a modal dialog, reports the code, announces it and closes', async () => {
    const onCode = vi.fn(), onClose = vi.fn();
    render(ui({ mode: 'single', onCode, onClose, make: engineOf(() => 'A1B2C3') }));
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    await flush(1000);
    expect(onCode).toHaveBeenCalledWith('A1B2C3'); expect(onClose).toHaveBeenCalled();
    expect(screen.getByTestId('announcer-polite')).toHaveTextContent('Scanned A1B2C3');
  });
  it('continuous mode is a non-modal panel (so it never silences the page scanner) and stays open', async () => {
    const onCode = vi.fn(), onClose = vi.fn();
    render(ui({ mode: 'continuous', onCode, onClose, make: engineOf(() => 'A1B2C3') }));
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'false');
    await flush(1000);
    expect(onCode).toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled();
  });
  it('explains a blocked camera and still points to typing or a scanner', async () => {
    setMedia(async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); });
    render(ui({ mode: 'single' }));
    await flush(200);
    expect(screen.getByText(/camera access is blocked/i)).toBeInTheDocument();
    expect(screen.getByText(/type the code|barcode scanner/i)).toBeInTheDocument();
  });
  it('Escape closes the single-mode dialog', async () => {
    vi.useRealTimers();
    const onClose = vi.fn(); render(ui({ mode: 'single', onClose }));
    await userEvent.setup().keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
