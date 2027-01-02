import { DEMO_FLAG_KEY } from './demo/flag';
import { shopAdminApi as live } from './live';

/**
 * The merchant's shop-order client. Live mode goes to the real API; once the user has chosen the demo it goes to the in-browser demo
 * service instead (loaded on demand, so the live bundle gains none of it). Screens import this and never branch on the mode themselves.
 */
type ShopAdminApi = typeof live;
const inDemo = (): boolean => { try { return sessionStorage.getItem(DEMO_FLAG_KEY) === '1'; } catch { return false; } };
const demoClient = async (): Promise<ShopAdminApi> => (await import('./demo/service')).demoShopAdmin;

const route = <K extends keyof ShopAdminApi>(name: K) => (async (...args: unknown[]) => {
  const target = inDemo() ? await demoClient() : live;
  return (target[name] as (...a: unknown[]) => unknown)(...args);
}) as unknown as ShopAdminApi[K];

export const shopAdminApi: ShopAdminApi = {
  getSettings: route('getSettings'), saveSettings: route('saveSettings'), listOrders: route('listOrders'),
  getOrder: route('getOrder'), setStatus: route('setStatus'), cancel: route('cancel'), confirmPayment: route('confirmPayment'),
};
