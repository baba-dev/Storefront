import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OrderLine, Receipt } from '../../api';
import { ReceiptDocument } from './html';
import { buildReceiptModel } from './model';
import { presetDefaults, resolveTemplate } from './template';

const fmt = (m: number) => `INR ${(m / 100).toFixed(2)}`;
const line = (o: Partial<OrderLine> = {}): OrderLine => ({ id: 'l1', variantId: 'v1', name: 'Kettle', sku: 'K-1', quantity: 2, unitPriceMinor: 50000, discountMinor: 0, taxMinor: 9000, totalMinor: 100000, ...o });
const receipt = (org: Partial<Receipt['organization']> = {}): Receipt => ({
  order: { id: 'o1', number: 'R-1', storeId: 's', createdAt: '2026-12-01T10:00:00Z', status: 'completed', currency: 'INR', subtotalMinor: 100000, discountMinor: 0, taxMinor: 9000, totalMinor: 100000, customerName: 'Asha', lines: [line()], payments: [{ id: 'p1', method: 'cash', amountMinor: 100000 }] },
  store: { name: 'Main', address: '1 Road' }, organization: { name: 'Acme', receiptHeader: 'Acme Stores', receiptFooter: 'Thank you', ...org }, printedAt: '2026-12-01T10:00:00Z',
});
const labelOf = (l: OrderLine) => ({ name: l.name, sku: l.sku });
const model = (r: Receipt, opts: { demo?: boolean; gift?: boolean } = {}) =>
  buildReceiptModel(r, resolveTemplate(r.organization.receiptTemplate, { header: r.organization.receiptHeader, footer: r.organization.receiptFooter }), { labelOf, ...opts });

describe('ReceiptDocument (Simple)', () => {
  it('renders the same visible content as the legacy receipt', () => {
    render(<ReceiptDocument model={model(receipt())} paper="thermal" fmt={fmt} />);
    const root = screen.getByTestId('receipt');
    expect(root).toHaveAttribute('data-paper', 'thermal');
    expect(root).toHaveAttribute('data-preset', 'simple');
    for (const t of ['Acme Stores', 'Main', '1 Road', 'R-1', 'Asha', 'Kettle (K-1)', 'TOTAL', 'Cash', 'Thank you']) expect(root).toHaveTextContent(t);
    expect(root).toHaveTextContent('INR 1000.00');
  });
  it('omits the test id for print copies', () => {
    render(<ReceiptDocument model={model(receipt())} paper="a4" fmt={fmt} printCopy />);
    expect(screen.queryByTestId('receipt')).toBeNull();
  });
  it('shows the DEMO flag', () => {
    render(<ReceiptDocument model={model(receipt(), { demo: true })} paper="thermal" fmt={fmt} />);
    expect(screen.getByText('DEMO — NOT A REAL SALE')).toBeInTheDocument();
  });
  it('renders merchant text literally and wraps long unbroken text', () => {
    const r = receipt({ receiptHeader: '<script>alert(1)</script>', receiptFooter: 'x'.repeat(200) });
    const { container } = render(<ReceiptDocument model={model(r)} paper="thermal" fmt={fmt} />);
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByText('<script>alert(1)</script>')).toBeInTheDocument();
    expect(screen.getByText('x'.repeat(200))).toHaveStyle({ overflowWrap: 'anywhere' });
  });
  it('gift model shows no money', () => {
    const { container } = render(<ReceiptDocument model={model(receipt(), { gift: true })} paper="thermal" fmt={fmt} />);
    expect(container.textContent).not.toMatch(/INR/);
    expect(container).toHaveTextContent('Kettle');
  });
  it('exposes the preset on the root', () => {
    const r = receipt({ receiptTemplate: presetDefaults('beautiful') });
    render(<ReceiptDocument model={model(r)} paper="thermal" fmt={fmt} />);
    expect(screen.getByTestId('receipt')).toHaveAttribute('data-preset', 'beautiful');
  });
});

describe('ReceiptDocument (Beautiful)', () => {
  const beautiful = () => receipt({ receiptTemplate: { version: 1, preset: 'beautiful', accent: '#B4532A' } }) as Receipt;
  const withMedia = () => { const r = beautiful(); r.order.lines = [line({ imageUrl: 'https://img.test/k.png', shortDescription: '1.7L steel kettle' })]; return r; };
  it('shows the description and a thumbnail for each line', () => {
    const { container } = render(<ReceiptDocument model={model(withMedia())} paper="thermal" fmt={fmt} />);
    expect(screen.getByText('1.7L steel kettle')).toBeInTheDocument();
    expect(container.querySelector('img')).toHaveAttribute('src', 'https://img.test/k.png');
  });
  it('hides a thumbnail that fails to load but keeps the line and its total', () => {
    const { container } = render(<ReceiptDocument model={model(withMedia())} paper="thermal" fmt={fmt} />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByTestId('receipt')).toHaveTextContent('Kettle');
    expect(screen.getByTestId('receipt')).toHaveTextContent('INR 1000.00');
  });
  it('exposes the accent as a CSS variable', () => {
    render(<ReceiptDocument model={model(withMedia())} paper="thermal" fmt={fmt} />);
    expect(screen.getByTestId('receipt').style.getPropertyValue('--r-accent')).toBe('#B4532A');
  });
  it('Simple never renders images', () => {
    const r = withMedia(); r.organization.receiptTemplate = undefined;
    const { container } = render(<ReceiptDocument model={model(r)} paper="thermal" fmt={fmt} />);
    expect(container.querySelector('img')).toBeNull();
  });
});
