import { describe, expect, it } from 'vitest';
import { DEMO_IDS } from '../seed';
import { toysProfile } from './toys';

const seed = toysProfile.build(new Date('2026-12-26T09:00:00Z'));

describe('Tinker Town Toys profile', () => {
  it('has the promised 214 orders and is deterministic', () => {
    expect(seed.orders).toHaveLength(214);
    expect(toysProfile.build(new Date('2026-12-26T18:00:00Z'))).toEqual(seed);
  });
  it('is clearly a sample shop owned by the demo owner', () => {
    expect(seed.org.name).toMatch(/\(sample\)$/);
    expect(seed.team[0]).toMatchObject({ id: DEMO_IDS.user, role: 'owner' });
    expect(toysProfile.checklist).toHaveLength(3);
  });
  it('offers at least three bundles whose components are plain stock-tracked items', () => {
    expect(seed.bundles.length).toBeGreaterThanOrEqual(3);
    const variants = new Map(seed.products.flatMap((p) => p.variants).map((v) => [v.id, v]));
    for (const b of seed.bundles) {
      expect(variants.get(b.variantId)).toMatchObject({ isBundle: true, trackStock: false });
      expect(b.components.length).toBeGreaterThanOrEqual(2);
      for (const c of b.components) expect(variants.get(c.variantId)).toMatchObject({ trackStock: true });
    }
  });
  it('has a gift wrapping service that is not stock tracked', () => {
    const wrap = seed.products.find((p) => /^Gift wrapping/.test(p.name));
    expect(wrap?.variants[0]).toMatchObject({ trackStock: false });
  });
  it('sells bundles and gift wrapping often enough to demo them', () => {
    const bundleIds = new Set(seed.bundles.map((b) => b.variantId));
    const wrapId = seed.products.find((p) => /^Gift wrapping/.test(p.name))!.variants[0]!.id;
    expect(seed.orders.filter((o) => o.lines.some((l) => bundleIds.has(l.variantId))).length).toBeGreaterThanOrEqual(20);
    expect(seed.orders.filter((o) => o.lines.some((l) => l.variantId === wrapId)).length).toBeGreaterThanOrEqual(15);
    const bundleLine = seed.orders.flatMap((o) => o.lines).find((l) => bundleIds.has(l.variantId));
    expect(bundleLine?.bundleComponents?.length).toBeGreaterThanOrEqual(2);
  });
  it('has stock for every tracked variant and stays small enough for sessionStorage', () => {
    for (const p of seed.products) for (const v of p.variants) if (v.trackStock) expect(seed.inventory.some((i) => i.variantId === v.id && i.onHand > 0)).toBe(true);
    expect(JSON.stringify(seed).length).toBeLessThan(1_200_000);
  });
});
