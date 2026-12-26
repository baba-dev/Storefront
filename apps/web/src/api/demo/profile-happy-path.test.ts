import { beforeEach, describe, expect, it } from 'vitest';
import type { DemoSlug } from './profiles/types';
import { demoApi, demoControls } from './service';

/** Grows as each outlet lands; the last task makes this the full list. */
const SLUGS: DemoSlug[] = ['toys', 'grocers', 'mall', 'pharmacy', 'electronics'];

describe.each(SLUGS)('%s demo shop in the service', (slug) => {
  beforeEach(async () => { sessionStorage.clear(); await demoControls.loadProfile(slug); });

  it('takes a cash sale on a plain item and numbers it after the seeded history', async () => {
    const me = await demoApi.me();
    const store = me.stores[0]!;
    const before = await demoApi.listOrders({ storeId: store.id });
    const product = (await demoApi.listAllProducts()).flatMap((p) => p.variants)
      .find((v) => v.trackStock && !v.batchTracking && !v.isBundle && v.trackingMode !== 'serial' && v.measurementMode !== 'weighted')!;
    const register = (await demoApi.listRegisters()).find((r) => r.storeId === store.id)!;
    const session = await demoApi.openSession({ registerId: register.id, openingCashMinor: 0 });
    const receipt = await demoApi.checkout({
      registerSessionId: session.id, idempotencyKey: crypto.randomUUID(), lines: [{ variantId: product.id, quantity: 1 }],
      tender: { method: 'cash', amountMinor: 10_000_000 },
    });
    const after = await demoApi.listOrders({ storeId: store.id });
    expect(after).toHaveLength(before.length + 1);
    expect(new Set(after.map((o) => o.number)).size).toBe(after.length);
    expect(receipt.order.status).toBe('completed');
  });
});
