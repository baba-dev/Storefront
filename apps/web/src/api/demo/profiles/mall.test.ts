import { describe, expect, it } from 'vitest';
import { DEMO_IDS } from '../seed';
import { mallProfile } from './mall';

const seed = mallProfile.build(new Date('2026-12-26T09:00:00Z'));

describe('Orchid Square Mall profile', () => {
  it('has the promised 419 orders, deterministic, owned by the demo owner', () => {
    expect(seed.orders).toHaveLength(419);
    expect(mallProfile.build(new Date('2026-12-26T21:00:00Z'))).toEqual(seed);
    expect(seed.org.name).toMatch(/\(sample\)$/);
    expect(seed.team[0]).toMatchObject({ id: DEMO_IDS.user, role: 'owner' });
    expect(mallProfile.checklist).toHaveLength(3);
    expect(JSON.stringify(seed).length).toBeLessThan(1_500_000);
  });
  it('runs three stores, each with a register and at least 80 orders', () => {
    expect(seed.stores).toHaveLength(3);
    expect(new Set(seed.stores.map((s) => s.name)).size).toBe(3);
    for (const s of seed.stores) {
      expect(seed.registers.some((r) => r.storeId === s.id)).toBe(true);
      expect(seed.orders.filter((o) => o.storeId === s.id).length).toBeGreaterThanOrEqual(80);
      expect(seed.team.filter((t) => t.role !== 'owner').every((t) => t.storeIds.includes(s.id))).toBe(true);
    }
  });
  it('lets at least a quarter of shoppers split the bill across two tenders that add up', () => {
    const paid = (o: (typeof seed.orders)[number]) => o.payments.filter((p) => p.amountMinor > 0);
    const split = seed.orders.filter((o) => paid(o).length === 2);
    expect(split.length / seed.orders.length).toBeGreaterThanOrEqual(0.25);
    for (const o of split) {
      expect(new Set(paid(o).map((p) => p.method)).size).toBe(2);
      expect(paid(o).reduce((n, p) => n + p.amountMinor - (p.changeMinor ?? 0), 0)).toBe(o.totalMinor);
    }
  });
  it('has stock for every stock-tracked variant in every store, and different ranges sell in different stores', () => {
    for (const p of seed.products) for (const v of p.variants) if (v.trackStock) for (const s of seed.stores) {
      expect(seed.inventory.some((i) => i.variantId === v.id && i.storeId === s.id && i.onHand > 0)).toBe(true);
    }
    const sold = (storeId: string) => new Set(seed.orders.filter((o) => o.storeId === storeId).flatMap((o) => o.lines.map((l) => l.variantId)));
    const [a, b] = seed.stores.map((s) => sold(s.id)) as [Set<string>, Set<string>];
    expect([...a].filter((x) => !b.has(x)).length).toBeGreaterThan(5);
  });
});
