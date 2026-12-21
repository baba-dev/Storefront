import { describe, expect, it } from 'vitest';
import { demoApi } from './service';
import { demoProducts, demoRegisters, demoStores } from './seed';

async function sell(variantId: string) {
  const session = (await demoApi.activeSession(demoRegisters[0]!.id)) ?? (await demoApi.openSession({ registerId: demoRegisters[0]!.id, openingCashMinor: 0 }));
  return demoApi.checkout({ registerSessionId: session.id, idempotencyKey: crypto.randomUUID(), lines: [{ variantId, quantity: 1 }], tender: { method: 'cash', amountMinor: 1_000_000 } });
}

describe('demo receipt template storage', () => {
  it('returns the saved template on the receipt', async () => {
    await demoApi.updateOrganization({ receiptTemplate: { version: 1, preset: 'beautiful' } });
    const r = await sell(demoProducts[0]!.variants[0]!.id);
    expect((r.organization.receiptTemplate as { preset: string }).preset).toBe('beautiful');
  });
  it('returns store contact details on the receipt', async () => {
    await demoApi.updateStore(demoStores[0]!.id, { phone: '+91 98765 43210', email: 'shop@example.test', website: 'example.test' });
    const r = await demoApi.getReceipt((await sell(demoProducts[1]!.variants[0]!.id)).order.id);
    expect(r.store).toMatchObject({ phone: '+91 98765 43210', email: 'shop@example.test', website: 'example.test' });
  });
  it('copies product image and short description onto seeded product lines', async () => {
    const r = await sell(demoProducts[0]!.variants[0]!.id);
    expect(r.order.lines[0]!.shortDescription).toBeTruthy();
    expect(r.order.lines[0]!.imageUrl).toMatch(/^data:image\/svg\+xml/);
  });
});
