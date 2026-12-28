import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_FLAG_KEY } from './demo/flag';

const live = vi.hoisted(() => ({ listOrders: vi.fn(async () => ({ data: [], page: { cursor: null } })), getSettings: vi.fn(), saveSettings: vi.fn(), getOrder: vi.fn(), setStatus: vi.fn(), cancel: vi.fn(), confirmPayment: vi.fn() }));
const demo = vi.hoisted(() => ({ listOrders: vi.fn(async () => ({ data: [{ id: 'DEMO-1' }], page: { cursor: null } })), getSettings: vi.fn(), saveSettings: vi.fn(), getOrder: vi.fn(), setStatus: vi.fn(), cancel: vi.fn(), confirmPayment: vi.fn() }));
vi.mock('./live', () => ({ shopAdminApi: live }));
vi.mock('./demo/service', () => ({ demoShopAdmin: demo }));
import { shopAdminApi } from './shop-admin';

afterEach(() => { sessionStorage.clear(); vi.clearAllMocks(); });

describe('shopAdminApi', () => {
  it('goes to the live client by default and never loads the demo', async () => {
    await shopAdminApi.listOrders({ status: 'new', limit: 5 });
    expect(live.listOrders).toHaveBeenCalledWith({ status: 'new', limit: 5 });
    expect(demo.listOrders).not.toHaveBeenCalled();
  });
  it('goes to the demo service, with the same arguments, once demo mode is chosen', async () => {
    sessionStorage.setItem(DEMO_FLAG_KEY, '1');
    const page = await shopAdminApi.listOrders({ limit: 5 });
    expect(page.data.map((o) => o.id)).toEqual(['DEMO-1']);
    expect(demo.listOrders).toHaveBeenCalledWith({ limit: 5 });
    await shopAdminApi.confirmPayment('DEMO-1', { idempotencyKey: 'k', method: 'cash' });
    expect(demo.confirmPayment).toHaveBeenCalledWith('DEMO-1', { idempotencyKey: 'k', method: 'cash' });
    expect(live.confirmPayment).not.toHaveBeenCalled();
  });
  it('covers every method the live client has', () => {
    expect(Object.keys(shopAdminApi).sort()).toEqual(['cancel', 'confirmPayment', 'getOrder', 'getSettings', 'listOrders', 'saveSettings', 'setStatus']);
  });
});
