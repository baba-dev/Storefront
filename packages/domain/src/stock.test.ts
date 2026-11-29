import { describe, expect, it } from 'vitest';
import { nextStock, requireStock } from './stock';
describe('inventory invariants', () => {
  it('decrements valid available stock', () => expect(nextStock(5,-3)).toBe(2));
  it('rejects negative stock', () => expect(() => requireStock(1,2)).toThrow('INSUFFICIENT_STOCK'));
  it('rejects invalid stock or quantities', () => {
    expect(() => nextStock(1.1,1)).toThrow();
    expect(() => requireStock(5,0)).toThrow();
  });
});
