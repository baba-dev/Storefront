import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeOrder, normalizeReceipt } from './compat';
import { liveApi } from './live';

type Call = { url: string; method: string; body: unknown };
function mockFetch(responses: Record<string, unknown>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const key = `${method} ${new URL(url, 'http://x.test').pathname}`;
    return new Response(JSON.stringify({ data: responses[key] ?? {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe('live receipt template adapters', () => {
  it('sends receiptTemplate in the organization PATCH body and omits logoUrl (server-derived)', async () => {
    const calls = mockFetch({ 'GET /api/v1/organization': { id: 'o', name: 'Acme', currency: 'INR' }, 'PATCH /api/v1/organization': { id: 'o', name: 'Acme', currency: 'INR' } });
    await liveApi.updateOrganization({ receiptTemplate: { version: 1, preset: 'beautiful' }, logoUrl: 'data:x' });
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ receiptTemplate: { version: 1, preset: 'beautiful' } });
  });
  it('sends store phone, email and website in the store PATCH body', async () => {
    const calls = mockFetch({ 'PATCH /api/v1/stores/s1': { id: 's1', name: 'Main', timezone: 'Asia/Kolkata', createdAt: 1 } });
    await liveApi.updateStore('s1', { phone: '+91 1', email: 'a@b.test', website: 'b.test' });
    expect(calls[0]!.body).toEqual({ phone: '+91 1', email: 'a@b.test', website: 'b.test' });
  });
  it('keeps imageUrl and shortDescription on server order lines', () => {
    const o = normalizeOrder({ id: 'o', orderNumber: 'R-1', storeId: 's', createdAt: 1, status: 'completed', currency: 'INR', subtotalMinor: 1, discountMinor: 0, taxMinor: 0, totalMinor: 1, items: [{ id: 'l', variantId: 'v', name: 'Kettle', sku: 'K', quantity: 1, unitPriceMinor: 1, discountMinor: 0, taxMinor: 0, totalMinor: 1, imageUrl: 'https://i.test/k.png', shortDescription: 'Steel' }], payments: [] } as never);
    expect(o.lines[0]).toMatchObject({ imageUrl: 'https://i.test/k.png', shortDescription: 'Steel' });
  });
  it('passes receipt template, logo and store contact through; old servers without them still normalize', () => {
    const full = normalizeReceipt({ order: { id: 'o', number: 'R', lines: [], payments: [], createdAt: '2026-01-01T00:00:00Z' } as never, store: { name: 'S', phone: '1' } as never, organization: { name: 'O', receiptTemplate: { version: 1 }, logoUrl: '/api/v1/media/a' } as never });
    expect(full.organization.receiptTemplate).toEqual({ version: 1 });
    expect(full.organization.logoUrl).toBe('/api/v1/media/a');
    expect(full.store.phone).toBe('1');
    const old = normalizeReceipt({ order: { id: 'o', number: 'R', lines: [], payments: [], createdAt: '2026-01-01T00:00:00Z' } as never, store: { name: 'S' }, organization: { name: 'O' } });
    expect(old.organization.receiptTemplate).toBeUndefined();
  });
});
