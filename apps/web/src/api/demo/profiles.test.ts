import { describe, expect, it } from 'vitest';
import { DEMO_META } from './profiles/meta';
import { isDemoSlug } from './profiles';

describe('demo profile registry', () => {
  it('recognises real slugs only', () => {
    for (const s of ['toys', 'grocers', 'mall', 'pharmacy', 'electronics', 'classic']) expect(isDemoSlug(s)).toBe(true);
    for (const s of ['nope', '', 'TOYS', '__proto__', 'constructor']) expect(isDemoSlug(s)).toBe(false);
  });
  it('lists the five outlets with the promised order counts, without classic', () => {
    expect(DEMO_META.map((m) => [m.slug, m.orders])).toEqual([['toys', 214], ['grocers', 342], ['mall', 419], ['pharmacy', 204], ['electronics', 136]]);
    for (const m of DEMO_META) { expect(m.name.length).toBeGreaterThan(3); expect(m.tagline.length).toBeGreaterThan(10); expect(m.highlights.length).toBeGreaterThan(0); }
  });
});
