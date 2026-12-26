import { describe, expect, it } from 'vitest';
import { roles } from '@storefront/domain';
import { canAccess, routePermission } from './permissions';

describe('online orders route permission', () => {
  it('maps to shop:manage', () => { expect(routePermission['online-orders']).toBe('shop:manage'); });
  it('is open to owner and manager only', () => {
    for (const r of roles) expect(canAccess(r, 'online-orders'), r).toBe(r === 'owner' || r === 'manager');
    expect(canAccess('cashier', 'online-orders')).toBe(false);
    expect(canAccess(null, 'online-orders')).toBe(false);
  });
});
