import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';

const { warm } = vi.hoisted(() => ({ warm: vi.fn() }));
vi.mock('./camera/default-engine', () => ({ warmCameraEngine: warm, makeDefaultEngine: vi.fn() }));
import { ScanProvider } from './ScanProvider';

afterEach(() => { vi.useRealTimers(); warm.mockReset(); });

describe('ScanProvider camera warm-up', () => {
  const setup = () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn() } });
    return render(<AnnouncerProvider><ToastProvider><ScanProvider>{null}</ScanProvider></ToastProvider></AnnouncerProvider>);
  };
  it('warms the camera engine once the page is idle', () => {
    vi.useFakeTimers(); setup(); vi.advanceTimersByTime(3500);
    expect(warm).toHaveBeenCalledTimes(1);
  });
  it('never fires after the provider is gone (it used to run after test teardown: "window is not defined")', () => {
    vi.useFakeTimers(); const { unmount } = setup(); unmount(); vi.advanceTimersByTime(10_000);
    expect(warm).not.toHaveBeenCalled();
  });
});
