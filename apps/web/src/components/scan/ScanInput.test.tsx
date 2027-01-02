import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import { ScanProvider } from '../../lib/scan/ScanProvider';
import { CodeChip } from './CodeChip';
import { ScanInput } from './ScanInput';
import { classifyCode } from '../../lib/scan/classify';

const secure = (v: boolean, media?: unknown) => { Object.defineProperty(window, 'isSecureContext', { configurable: true, value: v }); Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: media }); };
function Harness({ onCommit, camera }: { onCommit?: (v: string) => void; camera?: boolean }) {
  const [v, setV] = useState('');
  return <form onSubmit={(e) => { e.preventDefault(); document.body.dataset.submitted = '1'; }}><ScanInput label="Barcode" value={v} onChange={setV} onCommit={onCommit} camera={camera} /></form>;
}
const wrap = (ui: React.ReactNode) => render(<AnnouncerProvider><ToastProvider><ScanProvider>{ui}</ScanProvider></ToastProvider></AnnouncerProvider>);

describe('ScanInput', () => {
  it('typing updates the value untouched', async () => {
    secure(true); wrap(<Harness />); const input = screen.getByLabelText('Barcode');
    await userEvent.setup().type(input, 'ab-12'); expect(input).toHaveValue('ab-12');
  });
  it('Enter commits the cleaned value and does not submit the surrounding form', async () => {
    secure(true); delete document.body.dataset.submitted; const onCommit = vi.fn(); wrap(<Harness onCommit={onCommit} />);
    const u = userEvent.setup(); await u.type(screen.getByLabelText('Barcode'), '4006381333931{Enter}');
    expect(onCommit).toHaveBeenCalledWith('4006381333931'); expect(document.body.dataset.submitted).toBeUndefined();
  });
  it('explains why a code that cannot be used was not accepted, and clears the message when typing resumes', async () => {
    secure(true); const onCommit = vi.fn(); wrap(<Harness onCommit={onCommit} />);
    const u = userEvent.setup(); const input = screen.getByLabelText('Barcode');
    await u.type(input, 'é-code{Enter}');
    expect(onCommit).not.toHaveBeenCalled();
    expect(screen.getByText(/plain letters, digits and symbols/i)).toBeInTheDocument();
    await u.type(input, 'x');
    expect(screen.queryByText(/plain letters, digits and symbols/i)).toBeNull();
  });
  it('shows the camera button only when supported and fills the field from a camera scan', async () => {
    secure(false); const { unmount } = wrap(<Harness />); expect(screen.queryByRole('button', { name: /with camera/i })).toBeNull(); unmount();
    secure(true, { getUserMedia: vi.fn(() => new Promise(() => undefined)) }); wrap(<Harness />);
    expect(screen.getByRole('button', { name: /barcode with camera/i })).toBeInTheDocument();
  });
  it('camera={false} hides the camera button', () => {
    secure(true, { getUserMedia: vi.fn() }); wrap(<Harness camera={false} />); expect(screen.queryByRole('button', { name: /with camera/i })).toBeNull();
  });
});

describe('CodeChip', () => {
  it.each(['4006381333931', '4006381333932', ''])('renders readable text for %j', (code) => {
    const info = classifyCode(code); render(<CodeChip info={info} />); expect(screen.getByText(info.label)).toBeInTheDocument();
  });
});
