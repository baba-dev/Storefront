import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import { ScanProvider, useScan, useScanHandler } from './ScanProvider';

let api: ReturnType<typeof useScan>;
function Probe() { api = useScan(); return null; }
function Page({ onScan, modal, enabled }: { onScan: (e: { code: string; source: string }) => void; modal?: boolean; enabled?: boolean }) { useScanHandler({ onScan, modal, enabled }); return null; }
const wrap = (ui: React.ReactNode, defaultHandler?: (e: { code: string; source: string }) => void) =>
  render(<AnnouncerProvider><ToastProvider><ScanProvider defaultHandler={defaultHandler}><Probe />{ui}</ScanProvider></ToastProvider></AnnouncerProvider>);
const dispatch = (raw: string, source: 'wedge' | 'camera' | 'manual') => act(() => api.dispatch(raw, source));
const key = (k: string, target: EventTarget = window) => act(() => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
afterEach(() => vi.restoreAllMocks());

describe('ScanProvider camera', () => {
  const media = (v: unknown) => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: v });
  const secure = (v: boolean) => Object.defineProperty(window, 'isSecureContext', { configurable: true, value: v });
  it('reports camera support only with getUserMedia on a secure origin', () => {
    media({ getUserMedia: vi.fn() }); secure(true); wrap(null); expect(api.cameraSupported).toBe(true);
    secure(false); wrap(null); expect(api.cameraSupported).toBe(false);
    secure(true); media(undefined); wrap(null); expect(api.cameraSupported).toBe(false);
  });
  it('openCamera(continuous) shows a non-modal panel that Escape-free page handlers can live beside', () => {
    media({ getUserMedia: vi.fn(() => new Promise(() => undefined)) }); secure(true);
    wrap(null); act(() => api.openCamera('continuous'));
    expect(screen.getByRole('dialog', { name: /camera scanner/i })).toHaveAttribute('aria-modal', 'false');
    act(() => screen.getByRole('button', { name: 'Close camera' }).click());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('ScanProvider', () => {
  it('normalises noise before reaching the top handler', () => {
    const onScan = vi.fn(); wrap(<Page onScan={onScan} />);
    dispatch(']E0123456\r', 'wedge');
    expect(onScan).toHaveBeenCalledWith({ code: '123456', source: 'wedge' });
  });
  it('rejects unreadable codes with a visible message and no handler call', () => {
    const onScan = vi.fn(); wrap(<Page onScan={onScan} />);
    dispatch('é1234', 'manual');
    expect(onScan).not.toHaveBeenCalled(); expect(screen.getByText(/couldn.t read that code/i)).toBeInTheDocument();
  });
  it('falls back to the default handler when no page handler is registered', () => {
    const fallback = vi.fn(); wrap(null, fallback); dispatch('123456', 'wedge'); expect(fallback).toHaveBeenCalledWith({ code: '123456', source: 'wedge' });
  });
  it('a disabled handler does not receive scans', () => {
    const onScan = vi.fn(); const fallback = vi.fn(); wrap(<Page onScan={onScan} enabled={false} />, fallback); dispatch('123456', 'wedge');
    expect(onScan).not.toHaveBeenCalled(); expect(fallback).toHaveBeenCalled();
  });
  it('an open dialog silences non-modal handlers and the default handler', () => {
    const page = vi.fn(), fallback = vi.fn();
    wrap(<Page onScan={page} />, fallback);
    const dlg = document.createElement('div'); dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); document.body.append(dlg);
    try { dispatch('123456', 'wedge'); expect(page).not.toHaveBeenCalled(); expect(fallback).not.toHaveBeenCalled(); } finally { dlg.remove(); }
  });
  it('a modal handler still receives scans while a dialog is open', () => {
    const page = vi.fn(), form = vi.fn();
    wrap(<><Page onScan={page} /><Page onScan={form} modal /></>);
    const dlg = document.createElement('div'); dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); document.body.append(dlg);
    try { dispatch('123456', 'wedge'); expect(form).toHaveBeenCalledTimes(1); expect(page).not.toHaveBeenCalled(); } finally { dlg.remove(); }
  });
  it('camera repeats inside 1500 ms dispatch once; wedge repeats all count', () => {
    let now = 0; vi.spyOn(performance, 'now').mockImplementation(() => now);
    const onScan = vi.fn(); wrap(<Page onScan={onScan} />);
    dispatch('A1B2C3', 'camera'); now = 800; dispatch('A1B2C3', 'camera'); expect(onScan).toHaveBeenCalledTimes(1);
    now = 2000; dispatch('A1B2C3', 'camera'); expect(onScan).toHaveBeenCalledTimes(2);
    dispatch('A1B2C3', 'wedge'); dispatch('A1B2C3', 'wedge'); expect(onScan).toHaveBeenCalledTimes(4);
  });
  it('captures a wedge scan from the page but never from an ordinary text field', () => {
    let now = 0; vi.spyOn(performance, 'now').mockImplementation(() => now);
    const onScan = vi.fn(); wrap(<><Page onScan={onScan} /><input aria-label="notes" /></>);
    for (const c of '8901234') key(c); key('Enter'); expect(onScan).toHaveBeenCalledWith({ code: '8901234', source: 'wedge' });
    onScan.mockClear(); now = 10_000; const input = screen.getByLabelText('notes'); input.focus();
    for (const c of '8901234') key(c, input); key('Enter', input); expect(onScan).not.toHaveBeenCalled();
  });
});
