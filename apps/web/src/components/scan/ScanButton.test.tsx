import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import { ScanProvider } from '../../lib/scan/ScanProvider';
import { ScanButton } from './ScanButton';

const wrap = () => render(<AnnouncerProvider><ToastProvider><ScanProvider><ScanButton /></ScanProvider></ToastProvider></AnnouncerProvider>);
const media = (v: unknown) => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: v });

describe('ScanButton', () => {
  it('is hidden when the camera cannot be used', () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true }); media(undefined);
    wrap(); expect(screen.queryByRole('button', { name: /scan with camera/i })).toBeNull();
  });
  it('opens the continuous camera panel', () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true }); media({ getUserMedia: vi.fn(() => new Promise(() => undefined)) });
    wrap(); act(() => screen.getByRole('button', { name: /scan with camera/i }).click());
    expect(screen.getByRole('dialog', { name: /camera scanner/i })).toBeInTheDocument();
  });
});
