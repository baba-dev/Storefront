import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AnnouncerProvider, ToastProvider } from '@storefront/ui';
import type { Product } from '../../api';
import { ScanProvider } from '../../lib/scan/ScanProvider';
import { VariantBarcodeField, aliasesFor, barcodeBlock, formScanOutcome } from './VariantBarcodeField';

const v = (id: string, barcode: string | null, extra: object = {}) => ({ id, name: 'Default', sku: 'SKU-' + id, barcode, barcodeAliases: [], priceMinor: 100, ...extra });
const products = [
  { id: 'p1', name: 'Blue mug', active: true, variants: [v('v1', '4006381333931')] },
  { id: 'p2', name: 'Tea tin', active: true, variants: [v('v2', '5012345678900', { barcodeAliases: ['TEA-ALT-1'] })] },
  { id: 'p3', name: 'Rice', active: true, variants: [v('v3', null, { measurementMode: 'weighted', scalePlu: '12345' })] },
] as unknown as Product[];

const api = {
  generateVariantBarcode: vi.fn(async () => ({ barcode: 'SF7K4Q9M2XB' })),
  addVariantBarcodeAlias: vi.fn(async (_id: string, b: string) => ({ barcode: b })),
  removeVariantBarcodeAlias: vi.fn(async (_id: string, b: string) => ({ barcode: b })),
  updateVariant: vi.fn(async () => ({})),
};
vi.mock('../../state/session', () => ({ useSession: () => ({ api, can: () => true, mode: 'demo' }) }));

type Props = Partial<React.ComponentProps<typeof VariantBarcodeField>>;
const onAliasesChanged = vi.fn();
function Harness({ initial = '', ...rest }: Props & { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <VariantBarcodeField variantId="v9" value={value} onChange={setValue} aliases={[]} readOnly={false} canWrite products={products} onAliasesChanged={onAliasesChanged} {...rest} />;
}
const setup = (props: Props & { initial?: string } = {}) => render(
  <QueryClientProvider client={new QueryClient()}><AnnouncerProvider><ToastProvider><ScanProvider><MemoryRouter><Harness {...props} /></MemoryRouter></ScanProvider></ToastProvider></AnnouncerProvider></QueryClientProvider>);
const input = () => screen.getByRole('textbox', { name: /^barcode/i }) as HTMLInputElement;
beforeEach(() => { Object.values(api).forEach((f) => f.mockClear()); onAliasesChanged.mockClear(); });

describe('barcodeBlock', () => {
  it('is null for empty and ordinary codes', () => {
    expect(barcodeBlock('', products)).toBeNull();
    expect(barcodeBlock('9780306406157', products)).toBeNull();
  });
  it('names the product that already owns a main code, an alternate or a SKU', () => {
    expect(barcodeBlock('4006381333931', products)).toBe('Already used by Blue mug');
    expect(barcodeBlock('tea-alt-1', products)).toBe('Already used by Tea tin');
    expect(barcodeBlock('SKU-v2', products)).toBe('Already used by Tea tin');
  });
  it('ignores the variant being edited', () => {
    expect(barcodeBlock('4006381333931', products, 'v1')).toBeNull();
  });
  it('blocks a code shaped like a weighing-scale label', () => {
    expect(barcodeBlock('2012345000018', products)).toMatch(/weighing-scale label/i);
  });
  it('blocks text a barcode cannot hold', () => {
    expect(barcodeBlock('bad\u00e9', products)).toEqual(expect.any(String));
  });
});

describe('barcodeBlock with the saved code', () => {
  it('never blocks the code a variant already has saved (a weighed item may be given a matching PLU later)', () => {
    expect(barcodeBlock('2012345000018', products, 'v9', '2012345000018')).toBeNull();
    expect(barcodeBlock('2012345000018', products, 'v9', 'OTHER')).toMatch(/weighing-scale label/i);
  });
});

describe('aliasesFor', () => {
  it('reads the live list so the form refreshes after add, remove or upgrade', () => {
    expect(aliasesFor(products, 'v2', [])).toEqual(['TEA-ALT-1']);
    expect(aliasesFor(products, 'nope', ['stale'])).toEqual(['stale']);
    expect(aliasesFor([], undefined, [])).toEqual([]);
  });
});

describe('formScanOutcome', () => {
  it('fills an empty barcode', () => { expect(formScanOutcome('', '9780306406157')).toBe('set'); expect(formScanOutcome('   ', '9780306406157')).toBe('set'); });
  it('does nothing when the variant already has exactly that code', () => { expect(formScanOutcome('9780306406157', '9780306406157')).toBe('same'); });
  it('never overwrites a different code that is already there (it would unlink the old one on save)', () => { expect(formScanOutcome('4006381333931', '9780306406157')).toBe('keep'); });
});

describe('VariantBarcodeField', () => {
  it('shows a status chip for the typed code and a preview when it is encodable', async () => {
    setup({ initial: '9780306406157' });
    expect(await screen.findByText('Valid EAN-13')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Barcode 9780306406157/ })).toBeInTheDocument();
  });
  it('after the 300 ms debounce reports a duplicate and marks the input invalid', async () => {
    setup(); const u = userEvent.setup();
    await u.type(input(), '4006381333931');
    expect(screen.queryByText(/Already used by/)).toBeNull();
    expect(await screen.findByText('Already used by Blue mug')).toBeInTheDocument();
    expect(input()).toHaveAttribute('aria-invalid', 'true');
  });
  it('its action buttons are full-size touch targets (44 px), not the 36 px compact size', () => {
    setup({ initial: '' });
    const btn = screen.getByRole('button', { name: /generate/i });
    expect(btn.className).not.toContain('sf-btn-sm');
  });
  it('Generate is hidden once a code exists', () => {
    setup({ initial: '9780306406157' });
    expect(screen.queryByRole('button', { name: /generate/i })).toBeNull();
  });
  it('Generate on a saved variant asks the server and fills the field', async () => {
    setup(); await userEvent.setup().click(screen.getByRole('button', { name: /generate store code/i }));
    await waitFor(() => expect(api.generateVariantBarcode).toHaveBeenCalledWith('v9'));
    await waitFor(() => expect(input().value).toBe('SF7K4Q9M2XB'));
    expect(onAliasesChanged).toHaveBeenCalled();
  });
  it('Generate on an unsaved variant makes a local store code and never calls the server', async () => {
    setup({ variantId: undefined }); await userEvent.setup().click(screen.getByRole('button', { name: /generate store code/i }));
    await waitFor(() => expect(input().value).toMatch(/^SF[0-9A-HJKMNP-TV-Z]{9}$/));
    expect(api.generateVariantBarcode).not.toHaveBeenCalled();
  });
  it('read-only or no catalog:write offers no Generate', () => {
    setup({ canWrite: false }); expect(screen.queryByRole('button', { name: /generate/i })).toBeNull();
  });
  it('lists alternates and removes one only after confirming', async () => {
    setup({ aliases: ['ALT-ONE'] }); const u = userEvent.setup();
    expect(screen.getByText('ALT-ONE')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: /remove alternate ALT-ONE/i }));
    expect(api.removeVariantBarcodeAlias).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog'); await u.click(within(dialog).getByRole('button', { name: /remove/i }));
    await waitFor(() => expect(api.removeVariantBarcodeAlias).toHaveBeenCalledWith('v9', 'ALT-ONE'));
    expect(onAliasesChanged).toHaveBeenCalled();
  });
  it('adds a typed alternate; a code another product owns is refused', async () => {
    setup(); const u = userEvent.setup();
    const alt = screen.getByRole('textbox', { name: /add alternate code/i });
    await u.type(alt, '9780306406157'); await u.click(screen.getByRole('button', { name: /^add alternate$/i }));
    await waitFor(() => expect(api.addVariantBarcodeAlias).toHaveBeenCalledWith('v9', '9780306406157', 'auto'));
    await u.type(alt, '4006381333931'); await u.click(screen.getByRole('button', { name: /^add alternate$/i }));
    expect(await screen.findByText('Already used by Blue mug')).toBeInTheDocument();
    expect(api.addVariantBarcodeAlias).toHaveBeenCalledTimes(1);
  });
  it('Upgrade keeps the old code as an alternate first, then makes the store code main', async () => {
    setup({ initial: '2012345000018', products: [] }); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: /upgrade to store code/i }));
    await waitFor(() => expect(input().value).toMatch(/^SF/));
    expect(api.addVariantBarcodeAlias.mock.calls[0]).toEqual(['v9', '2012345000018', 'auto']);
    expect(api.updateVariant).toHaveBeenCalledWith('v9', { barcode: expect.stringMatching(/^SF/) });
    expect(api.addVariantBarcodeAlias.mock.invocationCallOrder[0]!).toBeLessThan(api.updateVariant.mock.invocationCallOrder[0]!);
  });
  it('if making the store code main fails the old code stays valid (field unchanged)', async () => {
    api.updateVariant.mockRejectedValueOnce(new Error('boom'));
    setup({ initial: '2012345000018', products: [] }); const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: /upgrade to store code/i }));
    await waitFor(() => expect(api.updateVariant).toHaveBeenCalled());
    expect(input().value).toBe('2012345000018');
    expect(api.removeVariantBarcodeAlias).not.toHaveBeenCalled();
  });
  it('Print label links to the labels page for a saved variant only', () => {
    const { unmount } = setup({ initial: '9780306406157' });
    expect(screen.getByRole('link', { name: /print label/i })).toHaveAttribute('href', '/labels');
    unmount(); setup({ initial: '9780306406157', variantId: undefined });
    expect(screen.queryByRole('link', { name: /print label/i })).toBeNull();
  });
});
