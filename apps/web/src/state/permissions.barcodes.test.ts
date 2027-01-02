import { describe, expect, it } from 'vitest';
import { canAccess, routePermission } from './permissions';

describe('Barcodes route', () => {
  it('needs catalog:read, so cashiers and up can open it, signed-out users cannot', () => {
    expect(routePermission.barcodes).toBe('catalog:read');
    expect(canAccess('cashier', 'barcodes')).toBe(true); expect(canAccess('owner', 'barcodes')).toBe(true); expect(canAccess(null, 'barcodes')).toBe(false);
  });
});
