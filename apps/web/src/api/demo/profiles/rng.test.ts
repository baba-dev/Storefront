import { describe, expect, it } from 'vitest';
import { mulberry32 } from './rng';

describe('mulberry32', () => {
  it('produces the same sequence for the same seed', () => {
    const a = mulberry32(1), b = mulberry32(1);
    const xs = Array.from({ length: 100 }, () => a.next());
    expect(Array.from({ length: 100 }, () => b.next())).toEqual(xs);
  });
  it('differs between seeds', () => {
    expect(mulberry32(1).next()).not.toBe(mulberry32(2).next());
  });
  it('int stays within inclusive bounds', () => {
    const r = mulberry32(7);
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) { const n = r.int(3, 5); expect(n).toBeGreaterThanOrEqual(3); expect(n).toBeLessThanOrEqual(5); seen.add(n); }
    expect([...seen].sort()).toEqual([3, 4, 5]);
  });
  it('id returns a v4-shaped uuid and is unique over a stream', () => {
    const r = mulberry32(9);
    const ids = Array.from({ length: 500 }, () => r.id());
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBe(500);
  });
  it('weighted never picks a zero-weight entry', () => {
    const r = mulberry32(3);
    for (let i = 0; i < 200; i++) expect(r.weighted([['a', 0], ['b', 1]] as const)).toBe('b');
  });
});
