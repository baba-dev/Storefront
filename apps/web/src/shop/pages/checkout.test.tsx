import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShopOrderStatus, ShopProduct } from '@storefront/contracts';
import { ShopApp } from '../ShopApp';
import { useCart } from '../cart';

const config = { name: 'Corner Shop', currency: 'INR', deliveryFeeMinor: 4000, freeDeliveryOverMinor: 100000, pickupEnabled: true, codEnabled: true, upiEnabled: true, heroTitle: '', heroTagline: '', contactText: 'Call 98765', policyText: '' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P1 = uuid(1), V1 = uuid(11), P2 = uuid(2), V2 = uuid(12);
const product = (id: string, vid: string, name: string, price: number, over: Partial<ShopProduct['variants'][number]> = {}): ShopProduct => ({
  id, name, description: null, categoryId: null, imageUrl: null, currency: 'INR', fromPriceMinor: price, featured: false,
  variants: [{ id: vid, name: 'Default', priceMinor: price, taxMode: 'inclusive', taxRateBps: 0, stock: 'in_stock', sellable: true, ...over }],
});
let catalogue = [product(P1, V1, 'Wooden train', 25000), product(P2, V2, 'Puzzle', 12000)];
const originalCatalogue = catalogue;
const placedOk = { code: 'SO-ABCD2345', statusToken: 'tok_123', totalMinor: 66000, deliveryFeeMinor: 4000, paymentPreference: 'upi', upiUri: 'upi://pay?pa=shop@upi&pn=Corner%20Shop&am=660.00&cu=INR&tn=SO-ABCD2345' };

type Order = (init: RequestInit & { body?: string }, url: URL) => Response;
function serve(opts: { order?: Order; status?: (token: string, code: string) => Response; products?: ShopProduct[]; cfg?: Partial<typeof config> } = {}) {
  const fn = vi.fn(async (input: string, init: RequestInit & { body?: string } = {}) => {
    const url = new URL(input, 'http://localhost');
    const products = opts.products ?? catalogue;
    if (url.pathname === '/api/v1/shop/config') return json(200, { data: { ...config, ...opts.cfg } });
    if (url.pathname === '/api/v1/shop/categories') return json(200, { data: [] });
    if (url.pathname === '/api/v1/shop/products') return json(200, { data: products, page: { cursor: null } });
    const one = /^\/api\/v1\/shop\/products\/(.+)$/.exec(url.pathname);
    if (one) { const p = products.find((x) => x.id === one[1]); return p ? json(200, { data: p }) : json(404, { error: { code: 'NOT_FOUND', message: 'Product not found.' } }); }
    if (url.pathname === '/api/v1/shop/orders' && init.method === 'POST') return (opts.order ?? (() => json(201, { data: placedOk })))(init, url);
    const st = /^\/api\/v1\/shop\/orders\/(.+)$/.exec(url.pathname);
    if (st && opts.status) return opts.status((init.headers as Record<string, string> | undefined)?.['X-Order-Token'] ?? '', st[1]!);
    return json(404, {});
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}
const posts = (fn: ReturnType<typeof serve>) => fn.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === 'POST');
const go = (path: string) => window.history.pushState({}, '', path);

beforeEach(() => {
  useCart.setState({ lines: [{ variantId: V1, quantity: 2, productId: P1 }, { variantId: V2, quantity: 1, productId: P2 }] });
  sessionStorage.clear(); window.scrollTo = vi.fn(); catalogue = originalCatalogue;
});
afterEach(() => vi.unstubAllGlobals());

describe('CartPage', () => {
  it('shows hydrated lines with an estimated total and a checkout link', async () => {
    serve(); go('/shop/cart'); render(<ShopApp />);
    expect(await screen.findByRole('link', { name: 'Wooden train' })).toBeVisible();
    expect(screen.getAllByText('Estimated total').length).toBeGreaterThan(0);
    expect(screen.getByText(/Estimate only/)).toBeVisible();
    // 2 x 250 + 120 = 620 items, plus 40 delivery (below the free threshold of 1000)
    expect(await screen.findByRole('link', { name: 'Checkout' })).toHaveAttribute('href', '/shop/checkout');
    expect(screen.getAllByText('₹660.00').length).toBeGreaterThan(0);
  });

  it('changes quantity and removes a line', async () => {
    serve(); go('/shop/cart'); render(<ShopApp />);
    await screen.findByRole('link', { name: 'Wooden train' });
    await userEvent.click(screen.getByRole('button', { name: 'Increase quantity of Wooden train' }));
    expect(useCart.getState().lines.find((l) => l.variantId === V1)?.quantity).toBe(3);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Puzzle from cart' }));
    expect(useCart.getState().lines.map((l) => l.variantId)).toEqual([V1]);
  });

  it('shows an honest row for a hidden item and blocks checkout until it is removed', async () => {
    serve({ products: [catalogue[1]!] }); go('/shop/cart'); render(<ShopApp />);
    expect(await screen.findByText('No longer available. Remove it to continue.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Checkout' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('link', { name: 'Checkout' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Remove Item from cart/ }));
    expect(await screen.findByRole('link', { name: 'Checkout' })).toBeVisible();
  });

  it('shows an empty state with a way back', async () => {
    useCart.setState({ lines: [] }); serve(); go('/shop/cart'); render(<ShopApp />);
    expect(await screen.findByText('Your cart is empty.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Browse products' })).toHaveAttribute('href', '/shop/products');
  });

  it('finds the product for a line saved without a product id', async () => {
    useCart.setState({ lines: [{ variantId: V1, quantity: 1 }] }); serve(); go('/shop/cart'); render(<ShopApp />);
    expect(await screen.findByRole('link', { name: 'Wooden train' })).toBeVisible();
  });
});

async function fillValid(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText('Full name'), 'Asha Rao');
  await user.type(screen.getByLabelText('Phone number'), '9876543210');
  await user.type(screen.getByLabelText('Address line 1'), '12 MG Road');
  await user.type(screen.getByLabelText('City or town'), 'Pune');
  await user.type(screen.getByLabelText('Pincode'), '411001');
}

describe('CheckoutPage', () => {
  it('has labelled fields with autocomplete hints and an inert honeypot', async () => {
    serve(); go('/shop/checkout'); render(<ShopApp />);
    expect(await screen.findByLabelText('Full name')).toHaveAttribute('autocomplete', 'name');
    expect(screen.getByLabelText('Phone number')).toHaveAttribute('autocomplete', 'tel');
    expect(screen.getByLabelText('Phone number')).toHaveAttribute('inputmode', 'tel');
    expect(screen.getByLabelText('Address line 1')).toHaveAttribute('autocomplete', 'address-line1');
    expect(screen.getByLabelText('Pincode')).toHaveAttribute('autocomplete', 'postal-code');
    expect(screen.getByLabelText('Pincode')).toHaveAttribute('inputmode', 'numeric');
    const honeypot = document.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(honeypot).toHaveAttribute('tabindex', '-1');
    expect(honeypot).toHaveAttribute('autocomplete', 'off');
    expect(honeypot.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('offers only the enabled payment options and swaps address for pickup', async () => {
    serve({ cfg: { codEnabled: false } }); go('/shop/checkout'); render(<ShopApp />);
    await screen.findByLabelText('Full name');
    expect(screen.getByRole('radio', { name: /UPI/ })).toBeChecked();
    expect(screen.queryByRole('radio', { name: /Cash on delivery/ })).toBeNull();
    expect(screen.queryByRole('radio', { name: /Pay at pickup/ })).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: /Store pickup/ }));
    expect(screen.queryByLabelText('Address line 1')).toBeNull();
    expect(screen.getByRole('radio', { name: /Pay at pickup/ })).toBeVisible();
  });

  it('shows inline errors linked to their inputs, an error summary with focus, and sends nothing', async () => {
    const fn = serve(); go('/shop/checkout'); render(<ShopApp />);
    await userEvent.click(await screen.findByRole('button', { name: 'Place order' }));
    const name = screen.getByLabelText('Full name');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Enter your name.');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
    expect(within(screen.getByRole('alert')).getByText(/Please fix/)).toBeVisible();
    expect(posts(fn)).toHaveLength(0);
  });

  it('places the order, sends no prices, clears the cart only on success and goes to the order page with the token in the fragment', async () => {
    const fn = serve(); go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(window.location.pathname).toBe('/shop/order/SO-ABCD2345'));
    expect(posts(fn)).toHaveLength(1);
    const body = JSON.parse(posts(fn)[0]![1]!.body as string);
    expect(body.items).toEqual([{ variantId: V1, quantity: 2 }, { variantId: V2, quantity: 1 }]);
    expect(JSON.stringify(body)).not.toMatch(/price|total|fee/i);
    expect(body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(useCart.getState().lines).toEqual([]);
    expect(window.location.pathname).toBe('/shop/order/SO-ABCD2345');
    expect(window.location.hash).toBe('#tok_123');
    expect(window.location.search).toBe('');
  });

  it('keeps the cart after SHOP_BUSY (a final no-order answer), lets the shopper retry, then clears on success', async () => {
    let attempt = 0;
    const fn = serve({ order: () => (++attempt === 1 ? json(503, { error: { code: 'SHOP_BUSY', message: 'busy' } }) : json(200, { data: placedOk })) });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByText(/The shop is very busy/)).toBeVisible();
    expect(useCart.getState().lines).toHaveLength(2);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Place order' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(useCart.getState().lines).toEqual([]));
    expect(posts(fn)).toHaveLength(2);
    expect(screen.queryByText(/not be ordered twice/)).toBeNull();
  });

  it('highlights the lines the server names on STOCK_CONFLICT and lets the shopper adjust', async () => {
    serve({ order: () => json(409, { error: { code: 'STOCK_CONFLICT', message: 'x', details: [V1] } }) });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    const review = await screen.findByRole('region', { name: 'Items to review' });
    expect(within(review).getByText(/not enough stock/)).toBeVisible();
    expect(within(review).getByRole('link', { name: 'Wooden train' })).toBeVisible();
    expect(within(review).queryByText('Puzzle')).toBeNull();
    expect(useCart.getState().lines).toHaveLength(2);
    await user.click(within(review).getByRole('button', { name: 'Decrease quantity of Wooden train' }));
    expect(useCart.getState().lines.find((l) => l.variantId === V1)?.quantity).toBe(1);
  });

  it('asks for another payment option on PAYMENT_UNAVAILABLE and shows a retry message on RATE_LIMITED', async () => {
    let code = 'PAYMENT_UNAVAILABLE';
    serve({ order: () => json(code === 'RATE_LIMITED' ? 429 : 422, { error: { code, message: 'm' } }) });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByText(/Choose another way to pay/)).toBeVisible();
    code = 'RATE_LIMITED';
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByText(/Too many attempts/)).toBeVisible();
    expect(useCart.getState().lines).toHaveLength(2);
  });

  it('disables the button while the order is in flight', async () => {
    let release: (r: Response) => void = () => undefined;
    serve({ order: () => new Promise<Response>((r) => { release = r; }) as unknown as Response });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByRole('button', { name: /Placing your order/ })).toBeDisabled();
    release(json(201, { data: placedOk }));
    await waitFor(() => expect(window.location.pathname).toBe('/shop/order/SO-ABCD2345'));
  });
});

const status = (over: Partial<ShopOrderStatus> = {}): ShopOrderStatus => ({
  code: 'SO-ABCD2345', status: 'new', paymentState: 'awaiting', fulfilment: 'delivery', items: [{ name: 'Wooden train', quantity: 2, lineTotalMinor: 50000 }, { name: 'Puzzle', quantity: 1, lineTotalMinor: 12000 }],
  totalMinor: 66000, deliveryFeeMinor: 4000, ...over,
});
const claim = /\bpaid\b|payment received/i;

describe('OrderPage', () => {
  beforeEach(() => { useCart.setState({ lines: [] }); });

  it('says it is waiting for the shop to confirm payment, never "paid", and offers UPI link and copy', async () => {
    sessionStorage.setItem('shop-order-v1:SO-ABCD2345', JSON.stringify({ upiUri: placedOk.upiUri, paymentPreference: 'upi', totalMinor: 66000, deliveryFeeMinor: 4000 }));
    const fn = serve({ status: (token) => (token === 'tok_123' ? json(200, { data: status() }) : json(404, { error: { code: 'NOT_FOUND', message: 'x' } })) });
    go('/shop/order/SO-ABCD2345#tok_123'); render(<ShopApp />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Order received' })).toBeVisible();
    expect(screen.getByText(/Waiting for the shop to confirm your payment/)).toBeVisible();
    expect(document.querySelector('main')!.textContent).not.toMatch(claim);
    expect(screen.getByRole('link', { name: 'Open my UPI app' })).toHaveAttribute('href', placedOk.upiUri);
    expect(screen.getByText('shop@upi')).toBeVisible();
    const call = fn.mock.calls.find((c) => String(c[0]).includes('/shop/orders/SO-'))!;
    expect((call[1] as RequestInit).headers).toMatchObject({ 'X-Order-Token': 'tok_123' });
    expect(String(call[0])).not.toContain('tok_123');
    expect(screen.getByText('₹620.00')).toBeVisible();
  });

  it('copies the UPI id and confirms politely', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    sessionStorage.setItem('shop-order-v1:SO-ABCD2345', JSON.stringify({ upiUri: placedOk.upiUri, paymentPreference: 'upi', totalMinor: 66000, deliveryFeeMinor: 4000 }));
    serve({ status: () => json(200, { data: status() }) });
    go('/shop/order/SO-ABCD2345#tok_123'); render(<ShopApp />);
    await userEvent.click(await screen.findByRole('button', { name: 'Copy UPI ID' }));
    expect(writeText).toHaveBeenCalledWith('shop@upi');
    expect(await screen.findByText('UPI ID copied')).toBeVisible();
  });

  it('falls back to instructions when the payment link was not kept', async () => {
    serve({ status: () => json(200, { data: status() }) });
    go('/shop/order/SO-ABCD2345#tok_123'); render(<ShopApp />);
    await screen.findByRole('heading', { level: 1, name: 'Order received' });
    expect(screen.queryByRole('link', { name: 'Open my UPI app' })).toBeNull();
    expect(screen.getByText(/Pay the way you chose when you ordered/)).toBeVisible();
  });

  it('shows cash instructions for cod and pickup', async () => {
    sessionStorage.setItem('shop-order-v1:SO-ABCD2345', JSON.stringify({ upiUri: null, paymentPreference: 'cod', totalMinor: 66000, deliveryFeeMinor: 4000 }));
    serve({ status: () => json(200, { data: status() }) });
    go('/shop/order/SO-ABCD2345#tok_123'); render(<ShopApp />);
    expect(await screen.findByText(/in cash ready for when your order arrives/)).toBeVisible();
    expect(document.querySelector('main')!.textContent).not.toMatch(claim);
  });

  it('polls and flips to the confirmed state when the shop confirms', async () => {
    let state: ShopOrderStatus = status();
    serve({ status: () => json(200, { data: state }) });
    go('/shop/order/SO-ABCD2345#tok_123');
    const { OrderPage } = await import('./OrderPage');
    // Render the page directly with a short interval; the route itself always uses the 30 second default.
    const { ShopConfigContext } = await import('../shop-context');
    const { MemoryRouter, Route, Routes } = await import('react-router');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ShopConfigContext.Provider value={config}>
          <MemoryRouter initialEntries={['/order/SO-ABCD2345#tok_123']}><Routes><Route path="/order/:code" element={<OrderPage pollMs={60} />} /></Routes></MemoryRouter>
        </ShopConfigContext.Provider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Order received' })).toBeVisible();
    state = status({ paymentState: 'confirmed', status: 'confirmed' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Payment confirmed' })).toBeVisible();
  });

  it('shows cancelled plainly', async () => {
    serve({ status: () => json(200, { data: status({ status: 'cancelled' }) }) });
    go('/shop/order/SO-ABCD2345#tok_123'); render(<ShopApp />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Order cancelled' })).toBeVisible();
    expect(screen.queryByText(/Pay by UPI/)).toBeNull();
  });

  it.each([['wrong token', '#bad'], ['no token', '']])('shows a calm not-found state for %s', async (_n, hash) => {
    serve({ status: () => json(404, { error: { code: 'NOT_FOUND', message: 'Order not found.' } }) });
    go('/shop/order/SO-ABCD2345' + hash); render(<ShopApp />);
    expect(await screen.findByRole('heading', { level: 1, name: /couldn.t find this order/ })).toBeVisible();
  });
});

const keyOf = (c: unknown[]) => JSON.parse((c[1] as { body: string }).body).idempotencyKey as string;
const bodyOf = (c: unknown[]) => (c[1] as { body: string }).body;
const MARKER = 'shop-checkout-pending-v1';
const dropped = () => { throw new TypeError('Failed to fetch'); };

describe('focus while correcting a form', () => {
  it('keeps focus and every keystroke in a field after a failed submit', async () => {
    serve(); go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
    const name = screen.getByLabelText('Full name');
    await user.click(name);
    await user.type(name, 'Asha');
    expect(name).toHaveValue('Asha');
    expect(name).toHaveFocus();
  });

  it('keeps focus on a payment option chosen after PAYMENT_UNAVAILABLE', async () => {
    serve({ order: () => json(422, { error: { code: 'PAYMENT_UNAVAILABLE', message: 'm' } }) });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await screen.findByText(/Choose another way to pay/);
    const cash = screen.getByRole('radio', { name: /Cash on delivery/ });
    await user.click(cash);
    expect(cash).toBeChecked();
    expect(cash).toHaveFocus();
  });
});

describe('an order whose outcome is unknown', () => {
  it('locks the form, retries with the same key and body, and finishes on the replay', async () => {
    let attempt = 0;
    const fn = serve({ order: () => { if (++attempt === 1) return dropped(); return json(200, { data: placedOk }); } });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByText(/do not know whether your order was placed/i)).toBeVisible();
    expect(document.body.textContent).not.toMatch(/not be ordered twice|Nothing was ordered/i);
    expect(screen.getByLabelText('Full name')).toBeDisabled();
    expect(screen.getByLabelText('Address line 1')).toBeDisabled();
    expect(useCart.getState().lines).toHaveLength(2);
    const stored = sessionStorage.getItem(MARKER) ?? '';
    expect(stored).not.toMatch(/Asha|98765|MG Road|Pune|411001/);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(useCart.getState().lines).toEqual([]));
    expect(window.location.pathname).toBe('/shop/order/SO-ABCD2345');
    const [first, second] = posts(fn);
    expect(keyOf(second!)).toBe(keyOf(first!));
    expect(bodyOf(second!)).toBe(bodyOf(first!));
    expect(sessionStorage.getItem(MARKER)).toBeNull();
  });

  it('only rotates the key after "Start over" is confirmed', async () => {
    let attempt = 0;
    const fn = serve({ order: () => { if (++attempt === 1) return dropped(); return json(201, { data: placedOk }); } });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await screen.findByRole('button', { name: 'Start over' });
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByText(/may have gone through/i)).toBeVisible();
    expect(screen.getByLabelText('Full name')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Full name')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    await user.click(screen.getByRole('button', { name: 'Yes, start over' }));
    const name = screen.getByLabelText('Full name');
    expect(name).toBeEnabled();
    await user.clear(screen.getByLabelText('City or town'));
    await user.type(screen.getByLabelText('City or town'), 'Mumbai');
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(posts(fn)).toHaveLength(2));
    expect(keyOf(posts(fn)[1]!)).not.toBe(keyOf(posts(fn)[0]!));
  });

  it('treats a definitive answer to the replay as the answer to the earlier attempt', async () => {
    let attempt = 0;
    serve({ order: () => { if (++attempt === 1) return dropped(); return json(409, { error: { code: 'STOCK_CONFLICT', message: 'x', details: [V1] } }); } });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'Items to review' })).toBeVisible();
    expect(screen.getByText(/earlier attempt did not go through/i)).toBeVisible();
    expect(screen.getByLabelText('Full name')).toBeEnabled();
    expect(sessionStorage.getItem(MARKER)).toBeNull();
  });

  it('treats a 500 without a known code as unknown too', async () => {
    serve({ order: () => json(500, { error: { code: 'INTERNAL_ERROR', message: 'boom' } }) });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByRole('button', { name: 'Start over' })).toBeVisible();
  });
});

describe('after a reload with an unresolved marker', () => {
  const seedMarker = () => sessionStorage.setItem(MARKER, JSON.stringify({ key: '3f2b8c1e-5d4a-4b7e-9c61-2a0e8d7f6b55', fp: 'other', at: Date.now() }));

  it('warns, and needs explicit confirmation before a different order gets a new key', async () => {
    seedMarker();
    const fn = serve(); go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    expect(await screen.findByText(/previous attempt may have gone through/i)).toBeVisible();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(posts(fn)).toHaveLength(0);
    await user.click(await screen.findByRole('button', { name: 'Yes, place a new order' }));
    await waitFor(() => expect(posts(fn)).toHaveLength(1));
    expect(keyOf(posts(fn)[0]!)).not.toBe('3f2b8c1e-5d4a-4b7e-9c61-2a0e8d7f6b55');
    expect(sessionStorage.getItem(MARKER)).toBeNull();
  });
});

describe('definitive failures', () => {
  it('rotate the key freely', async () => {
    let attempt = 0;
    const fn = serve({ order: () => (++attempt === 1 ? json(429, { error: { code: 'RATE_LIMITED', message: 'm' } }) : json(201, { data: placedOk })) });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByText(/try again in a few minutes/i)).toBeVisible();
    expect(screen.getByLabelText('Full name')).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(posts(fn)).toHaveLength(2));
    expect(keyOf(posts(fn)[1]!)).not.toBe(keyOf(posts(fn)[0]!));
  });
});

describe('items that disappear', () => {
  it('shows "no longer available" and blocks checkout after the product was hidden since it was loaded', async () => {
    serve({ order: () => { catalogue = [catalogue[1]!]; return json(422, { error: { code: 'ITEM_UNAVAILABLE', message: 'x', details: [V1] } }); } });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await screen.findByRole('region', { name: 'Items to review' });
    await user.click(screen.getByRole('link', { name: 'Back to cart' }));
    expect(await screen.findByText('No longer available. Remove it to continue.')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Checkout' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Checkout' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('clears the stock message once the shopper lowers the quantity', async () => {
    serve({ order: () => json(409, { error: { code: 'STOCK_CONFLICT', message: 'x', details: [V1] } }) });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    const review = await screen.findByRole('region', { name: 'Items to review' });
    await user.click(within(review).getByRole('button', { name: 'Decrease quantity of Wooden train' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Items to review' })).toBeNull());
  });

  it('says pincode for an INR shop', async () => {
    serve(); go('/shop/checkout'); render(<ShopApp />);
    await userEvent.click(await screen.findByRole('button', { name: 'Place order' }));
    expect(screen.getAllByText('Enter your pincode.').length).toBeGreaterThan(0);
  });
});

describe('order page polling', () => {
  it('stops polling once the order is not found', async () => {
    const fn = serve({ status: () => json(404, { error: { code: 'NOT_FOUND', message: 'x' } }) });
    const { OrderPage } = await import('./OrderPage');
    const { ShopConfigContext } = await import('../shop-context');
    const { MemoryRouter, Route, Routes } = await import('react-router');
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ShopConfigContext.Provider value={config}>
          <MemoryRouter initialEntries={['/order/SO-ABCD2345#tok']}><Routes><Route path="/order/:code" element={<OrderPage pollMs={30} />} /></Routes></MemoryRouter>
        </ShopConfigContext.Provider>
      </QueryClientProvider>,
    );
    await screen.findByRole('heading', { level: 1, name: /couldn.t find this order/ });
    await new Promise((r) => setTimeout(r, 200));
    expect(fn.mock.calls.filter((c) => String(c[0]).includes('/shop/orders/SO-')).length).toBe(1);
  });
});

describe('answers to a replay that do not prove "no order"', () => {
  const dropFirst = (second: () => Response) => { let n = 0; return () => (++n === 1 ? dropped() : second()); };
  const scenarios: [string, () => Response][] = [
    ['SHOP_DISABLED', () => json(404, { error: { code: 'SHOP_DISABLED', message: 'closed' } })],
    ['DUPLICATE_IDEMPOTENCY_CONFLICT', () => json(409, { error: { code: 'DUPLICATE_IDEMPOTENCY_CONFLICT', message: 'dup' } })],
    ['an edge 403 with no server error code', () => json(403, { notTheApi: true })],
  ];
  it.each(scenarios)('%s keeps the attempt unresolved and tells the shopper to contact the shop', async (_name, second) => {
    serve({ order: dropFirst(second) }); go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(within(screen.getByRole('alert')).getByText(/Call 98765/)).toBeVisible());
    const text = screen.getByRole('alert').textContent ?? '';
    expect(text).not.toMatch(/did not go through|no order was placed|nothing was ordered|place the order again/i);
    expect(text).toMatch(/do not know whether/i);
    expect(screen.getByLabelText('Full name')).toBeDisabled();
    expect(sessionStorage.getItem(MARKER)).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Start over' })).toBeVisible();
  });

  it('SHOP_DISABLED on a first attempt is a clean "shop closed" message and the key rotates', async () => {
    let n = 0;
    const fn = serve({ order: () => (++n === 1 ? json(404, { error: { code: 'SHOP_DISABLED', message: 'closed' } }) : json(201, { data: placedOk })) });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByText(/The shop is not open right now/)).toBeVisible();
    expect(screen.getByLabelText('Full name')).toBeEnabled();
    expect(sessionStorage.getItem(MARKER)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(posts(fn)).toHaveLength(2));
    expect(keyOf(posts(fn)[1]!)).not.toBe(keyOf(posts(fn)[0]!));
  });
});

describe('an order that is still in flight', () => {
  it('writes the marker (no personal details) before the reply arrives', async () => {
    serve({ order: () => new Promise<Response>(() => undefined) as unknown as Response });
    go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(sessionStorage.getItem(MARKER)).not.toBeNull());
    expect(sessionStorage.getItem(MARKER)).not.toMatch(/Asha|98765|MG Road|Pune|411001/);
  });

  it('warns after a reload mid-flight, and identical details reuse the same key', async () => {
    let n = 0;
    const fn = serve({ order: () => (++n === 1 ? (new Promise<Response>(() => undefined) as unknown as Response) : json(200, { data: placedOk })) });
    go('/shop/checkout');
    const first = render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(posts(fn)).toHaveLength(1));
    first.unmount();
    render(<ShopApp />);
    expect(await screen.findByText(/previous attempt may have gone through/i)).toBeVisible();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(posts(fn)).toHaveLength(2));
    expect(keyOf(posts(fn)[1]!)).toBe(keyOf(posts(fn)[0]!));
  });

  it('asks before a changed order after a mid-flight reload', async () => {
    let n = 0;
    const fn = serve({ order: () => (++n === 1 ? (new Promise<Response>(() => undefined) as unknown as Response) : json(201, { data: placedOk })) });
    go('/shop/checkout');
    const first = render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(posts(fn)).toHaveLength(1));
    first.unmount();
    render(<ShopApp />);
    await fillValid(user);
    await user.type(screen.getByLabelText(/Address line 2/), 'Flat 4');
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByRole('region', { name: 'Place a new order?' })).toBeVisible();
    expect(posts(fn)).toHaveLength(1);
  });
});

describe('confirmation panels', () => {
  async function unknown() {
    serve({ order: dropped }); go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await screen.findByRole('button', { name: 'Start over' });
    return user;
  }
  it('moves focus to the Start over panel, and Cancel or Escape returns focus to the trigger', async () => {
    const user = await unknown();
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    const panel = await screen.findByRole('region', { name: 'Start over?' });
    expect(panel).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Start over' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(await screen.findByRole('region', { name: 'Start over?' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Start over?' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start over' })).toHaveFocus();
  });
  it('moves focus into the form after a confirmed start over', async () => {
    const user = await unknown();
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    await user.click(await screen.findByRole('button', { name: 'Yes, start over' }));
    await waitFor(() => expect(screen.getByLabelText('Full name')).toHaveFocus());
  });
  it('moves focus to the new-order panel after a reload, and Cancel returns to Place order', async () => {
    sessionStorage.setItem(MARKER, JSON.stringify({ key: '3f2b8c1e-5d4a-4b7e-9c61-2a0e8d7f6b55', fp: 'other', at: Date.now() }));
    serve(); go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(await screen.findByRole('region', { name: 'Place a new order?' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Place order' })).toHaveFocus();
  });
});

describe('re-pressing Place order while a confirmation is open', () => {
  it('brings the panel back into view, focuses it and keeps the risk in its description', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    sessionStorage.setItem(MARKER, JSON.stringify({ key: '3f2b8c1e-5d4a-4b7e-9c61-2a0e8d7f6b55', fp: 'other', at: Date.now() }));
    const fn = serve(); go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    const panel = await screen.findByRole('region', { name: 'Place a new order?' });
    expect(panel).toHaveFocus();
    expect(panel).toHaveAccessibleDescription(/could create a second one/);
    await user.type(screen.getByLabelText(/Address line 2/), 'Flat 4');
    expect(screen.getByLabelText(/Address line 2/)).toHaveFocus();
    scroll.mockClear();
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    expect(screen.getByRole('region', { name: 'Place a new order?' })).toHaveFocus();
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(posts(fn)).toHaveLength(0);
  });

  it('does the same for the Start over panel', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    serve({ order: dropped }); go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await user.click(await screen.findByRole('button', { name: 'Start over' }));
    const panel = await screen.findByRole('region', { name: 'Start over?' });
    expect(panel).toHaveAccessibleDescription(/second order/);
    screen.getByRole('button', { name: 'Try again' }).focus();
    scroll.mockClear();
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    expect(screen.getByRole('region', { name: 'Start over?' })).toHaveFocus();
    expect(scroll).toHaveBeenCalledTimes(1);
  });
});

describe('server error pages without an API error code', () => {
  it('a 502 on a first attempt keeps the "try again exactly" guidance, not the contact-the-shop one', async () => {
    serve({ order: () => json(502, { gateway: 'bad' }) }); go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    const text = (await screen.findByRole('button', { name: 'Try again' }), screen.getByRole('alert').textContent ?? '');
    expect(text).toMatch(/Press Try again to send exactly the same order/);
    expect(text).not.toMatch(/still|contact the shop/i);
    expect(screen.getByLabelText('Full name')).toBeDisabled();
  });

  it('a first-attempt code-less 4xx says we cannot confirm, without "still"', async () => {
    serve({ order: () => json(403, { gateway: 'blocked' }) }); go('/shop/checkout'); render(<ShopApp />);
    const user = userEvent.setup();
    await fillValid(user);
    await user.click(screen.getByRole('button', { name: 'Place order' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/We cannot confirm your order/));
    expect(screen.getByRole('alert').textContent).not.toMatch(/still/i);
  });
});
