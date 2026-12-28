import { describe, expect, it } from 'vitest';
import { readFilters, writeFilters } from './filters';

const read = (qs: string) => readFilters(new URLSearchParams(qs));
describe('shop filters in the page address', () => {
  it('ignores values it cannot read and swaps a reversed price range', () => {
    expect(read('minPrice=abc&maxPrice=-5&inStock=yes&q=%20%20')).toEqual({});
    expect(read('minPrice=1e3&maxPrice=99999999999999999999')).toEqual({});
    expect(read('minPrice=900&maxPrice=100')).toEqual({ minPrice: 100, maxPrice: 900 });
  });
  it('reads back exactly what it wrote, and leaves the sort alone', () => {
    const all = { q: 'bear', category: 'c1', minPrice: 0, maxPrice: 50000, inStock: true, featured: true };
    const written = writeFilters(new URLSearchParams('sort=new&q=old&minPrice=5'), all);
    expect(readFilters(written)).toEqual(all);
    expect(written.get('sort')).toBe('new');
    expect(writeFilters(written, {}).toString()).toBe('sort=new');
  });
});
