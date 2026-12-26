import { describe, expect, it } from 'vitest';
import { estimateLine } from './pricing';

describe('estimateLine', () => {
  it('adds tax on top for tax-exclusive prices', () => {
    expect(estimateLine(10000, 2, 'exclusive', 1800)).toEqual({ subtotalMinor: 20000, taxMinor: 3600, totalMinor: 23600 });
  });
  it('treats an inclusive price as already containing tax', () => {
    expect(estimateLine(11800, 1, 'inclusive', 1800)).toEqual({ subtotalMinor: 11800, taxMinor: 1800, totalMinor: 11800 });
  });
  it('charges no tax at 0 bps in either mode', () => {
    expect(estimateLine(2500, 3, 'exclusive', 0)).toEqual({ subtotalMinor: 7500, taxMinor: 0, totalMinor: 7500 });
    expect(estimateLine(2500, 3, 'inclusive', 0)).toEqual({ subtotalMinor: 7500, taxMinor: 0, totalMinor: 7500 });
  });
  it('rounds half up exactly like the server (domain calculateLine)', () => {
    // 999 * 5% = 49.95 -> 50 ; 10 * 5% = 0.5 -> 1
    expect(estimateLine(999, 1, 'exclusive', 500).taxMinor).toBe(50);
    expect(estimateLine(10, 1, 'exclusive', 500).taxMinor).toBe(1);
    // inclusive 105 at 5%: 105*500/10500 = 5
    expect(estimateLine(105, 1, 'inclusive', 500)).toEqual({ subtotalMinor: 105, taxMinor: 5, totalMinor: 105 });
  });
});
