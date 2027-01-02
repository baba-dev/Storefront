import { describe, expect, it } from 'vitest';
import { DEMO_IDS } from '../seed';
import { dayStart } from './kit';
import { pharmacyProfile } from './pharmacy';

const DAY = 86_400_000;
const lots = (now: Date) => {
  const seed = pharmacyProfile.build(now);
  const t = dayStart(now);
  return {
    seed,
    expired: seed.inventoryBatches.filter((b) => Date.parse(b.expiryAt!) < t),
    near: seed.inventoryBatches.filter((b) => Date.parse(b.expiryAt!) >= t && Date.parse(b.expiryAt!) <= t + 30 * DAY),
  };
};

describe('CareWell Pharmacy profile', () => {
  const now = new Date('2026-12-26T09:00:00Z');
  const { seed } = lots(now);

  it('has the promised 204 orders, deterministic, owned by the demo owner', () => {
    expect(seed.orders).toHaveLength(204);
    expect(pharmacyProfile.build(new Date('2026-12-26T22:00:00Z'))).toEqual(seed);
    expect(seed.org.name).toMatch(/\(sample\)$/);
    expect(seed.team[0]).toMatchObject({ id: DEMO_IDS.user, role: 'owner' });
    expect(pharmacyProfile.checklist).toHaveLength(3);
    expect(JSON.stringify(seed).length).toBeLessThan(1_200_000);
  });
  it('tracks exactly 29 batches on batch-tracked, in-stock variants', () => {
    expect(seed.inventoryBatches).toHaveLength(29);
    const variants = new Map(seed.products.flatMap((p) => p.variants).map((v) => [v.id, v]));
    expect(new Set(seed.inventoryBatches.map((b) => b.id)).size).toBe(29);
    for (const b of seed.inventoryBatches) expect(variants.get(b.variantId)?.batchTracking).toBe(true);
    for (const v of variants.values()) if (v.batchTracking) {
      const assigned = seed.inventoryBatches.filter((b) => b.variantId === v.id).reduce((n, b) => n + b.quantity, 0);
      expect(assigned).toBeLessThanOrEqual(seed.inventory.find((i) => i.variantId === v.id)!.onHand);
    }
  });
  it.each(['2026-12-26T09:00:00Z', '2031-06-01T23:30:00Z'])('has one expired and one near-expiry lot when opened on %s', (iso) => {
    const { expired, near, seed: s } = lots(new Date(iso));
    expect(expired).toHaveLength(1);
    expect(expired[0]).toMatchObject({ status: 'quarantined' });
    expect(near).toHaveLength(1);
    expect(near[0]).toMatchObject({ status: 'active' });
    const t = dayStart(new Date(iso));
    for (const b of s.inventoryBatches) if (b !== expired[0] && b !== near[0]) expect(Date.parse(b.expiryAt!)).toBeGreaterThanOrEqual(t + 90 * DAY);
  });
});
