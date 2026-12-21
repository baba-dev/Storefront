import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { contrastRatio } from '../../lib/receipt/template';
import { ReceiptDesignerView } from './ReceiptDesigner';

const base = () => ({
  organization: { name: 'Acme', currency: 'INR', receiptHeader: null, receiptFooter: null, receiptTemplate: null as unknown, logoUrl: 'https://logo.test/old.png' as string | null },
  stores: [{ id: 's1', name: 'Main', address: '1 Road', phone: null, email: null, website: null }],
  onSave: vi.fn().mockResolvedValue(undefined),
  onSaveStore: vi.fn().mockResolvedValue(undefined),
  onUploadLogo: vi.fn(),
});

describe('ReceiptDesignerView', () => {
  it('switching preset updates the preview and applies preset toggles', async () => {
    const user = userEvent.setup();
    render(<ReceiptDesignerView {...base()} />);
    expect(screen.getByTestId('receipt')).toHaveAttribute('data-preset', 'simple');
    await user.click(screen.getByRole('radio', { name: /Beautiful/ }));
    expect(screen.getByTestId('receipt')).toHaveAttribute('data-preset', 'beautiful');
    expect(screen.getByRole('switch', { name: 'Product images' })).toBeChecked();
  });
  it('caps header text at 240 characters and shows a counter', async () => {
    const user = userEvent.setup();
    render(<ReceiptDesignerView {...base()} />);
    const header = screen.getByLabelText('Header');
    expect(header).toHaveAttribute('maxlength', '240');
    await user.type(header, 'hello');
    expect(screen.getByText('5/240')).toBeInTheDocument();
  });
  it('warns on a low-contrast accent and saves a clamped colour', async () => {
    const b = base(); const user = userEvent.setup();
    render(<ReceiptDesignerView {...b} />);
    await user.click(screen.getByRole('radio', { name: /Beautiful/ }));
    const hex = screen.getByLabelText('Accent colour (hex)');
    await user.clear(hex); await user.type(hex, '#ffee00');
    expect(screen.getByText(/low contrast/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save template' }));
    expect(b.onSave).toHaveBeenCalledTimes(1);
    const saved = b.onSave.mock.calls[0]![0] as { template: { preset: string; accent: string } };
    expect(saved.template.preset).toBe('beautiful');
    expect(contrastRatio(saved.template.accent, '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
  it('keeps the previous logo and shows the error when upload fails', async () => {
    const b = base(); b.onUploadLogo.mockRejectedValue(new Error('Use a PNG, JPEG or WebP under 2 MB.'));
    const user = userEvent.setup();
    const { container } = render(<ReceiptDesignerView {...b} />);
    await user.click(screen.getByRole('radio', { name: /Beautiful/ }));
    await user.upload(screen.getByLabelText('Logo image'), new File(['x'], 'logo.png', { type: 'image/png' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('under 2 MB');
    await waitFor(() => expect(container.querySelector('img.r-logo')).toHaveAttribute('src', 'https://logo.test/old.png'));
  });
  it('saves store contact details through onSaveStore', async () => {
    const b = base(); const user = userEvent.setup();
    render(<ReceiptDesignerView {...b} />);
    await user.type(screen.getByLabelText('Store phone'), '+91 98765 43210');
    await user.click(screen.getByRole('button', { name: 'Save store details' }));
    expect(b.onSaveStore).toHaveBeenCalledWith('s1', { phone: '+91 98765 43210', email: null, website: null });
  });
  it('merchant markup in notes is previewed as literal text', async () => {
    const user = userEvent.setup();
    const { container } = render(<ReceiptDesignerView {...base()} />);
    await user.click(screen.getByRole('radio', { name: /Detailed/ }));
    await user.type(screen.getByLabelText('Terms'), '<script>x</script>');
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByTestId('receipt')).toHaveTextContent('<script>x</script>');
  });
});
