import { describe, expect, it } from 'vitest';
import {
  allocateCogsOutflow,
  allocateLandedCost,
  allocateReturnCogs,
  calculateMarginBps,
  prorateLineLandedCost,
} from './cogs';

describe('COGS Moving Weighted Average Cost (WAC) invariants', () => {
  it('allocates proportional outflow and drains total_cost_minor to zero on last units', () => {
    // 3 units totaling 1000 minor (333.33 each)
    const first = allocateCogsOutflow(3, 1000, 1);
    expect(first).toEqual({ unitCostMinor: 333, totalCostMinor: 333 });
    const rest = allocateCogsOutflow(2, 1000 - first.totalCostMinor, 2);
    expect(rest.totalCostMinor).toBe(667);
    expect(first.totalCostMinor + rest.totalCostMinor).toBe(1000);
  });

  it('uses fallback catalog cost when stock balance cost is zero', () => {
    expect(allocateCogsOutflow(0, 0, 2, 1500)).toEqual({ unitCostMinor: 1500, totalCostMinor: 3000 });
    expect(allocateCogsOutflow(5, 0, 2, 0)).toEqual({ unitCostMinor: 0, totalCostMinor: 0 });
    // Prevent phantom expense: current catalog cost cannot retrospectively
    // create COGS for a zero-valued inventory asset.
    expect(allocateCogsOutflow(5, 0, 2, 1500)).toEqual({ unitCostMinor: 0, totalCostMinor: 0 });
    expect(() => allocateCogsOutflow(0, 5, 1, 1500)).toThrow(/nonempty cost pool/);
    expect(() => allocateCogsOutflow(2, -1, 1, 10)).toThrow(/safe integer/);
  });

  it('distributes landed costs across PO lines with exact remainder conservation', () => {
    const lines = [
      { id: 'a', quantity: 2, unitCostMinor: 1000 },
      { id: 'b', quantity: 1, unitCostMinor: 1000 },
    ];
    const byVal = allocateLandedCost(lines, 100, 'by_value');
    expect(byVal.get('a')).toBe(67);
    expect(byVal.get('b')).toBe(33);
    expect((byVal.get('a') ?? 0) + (byVal.get('b') ?? 0)).toBe(100);

    const byQty = allocateLandedCost(
      [
        { id: 'x', quantity: 1, unitCostMinor: 5000 },
        { id: 'y', quantity: 1, unitCostMinor: 1000 },
      ],
      101,
      'by_quantity'
    );
    expect((byQty.get('x') ?? 0) + (byQty.get('y') ?? 0)).toBe(101);
  });

  it('prorates partial PO receipt landed costs and partial return COGS cumulatively', () => {
    const r1 = prorateLineLandedCost(100, 3, 0, 1);
    const r2 = prorateLineLandedCost(100, 3, 1, 2);
    expect(r1 + r2).toBe(100);

    const c1 = allocateReturnCogs(1000, 3, 0, 1);
    const c2 = allocateReturnCogs(1000, 3, 1, 2);
    expect(c1 + c2).toBe(1000);
  });

  it('calculates gross margin bps safely including zero and negative margins', () => {
    expect(calculateMarginBps(10000, 6000)).toBe(4000); // 40.00%
    expect(calculateMarginBps(10000, 12000)).toBe(-2000); // -20.00%
    expect(calculateMarginBps(0, 500)).toBe(0);
  });
});
