import type { ReactNode } from 'react';
import { Banner } from '@storefront/ui';
import { PageHead } from '../../components/PageHead';
import { useSession } from '../../state/session';
import type { DemoShopSlug } from '../../lib/demo-shop-slugs';
import { useDemoShopOutlet } from './useDemoOutlet';

/** The shop admin screens exist in live mode and in the five demo outlets that have a demo shop; the classic demo has none. */
export const shopAdminAvailable = (mode: string, demoShop: DemoShopSlug | null): boolean => mode === 'live' || (mode === 'demo' && demoShop !== null);

/** The classic demo has no shop. The page says so plainly instead of showing invented orders. */
export function DemoShopUnavailable({ title = 'Online orders' }: { title?: string }) {
  return (
    <div className="page">
      <PageHead art="basket" title={title} />
      <Banner tone="demo" title="Not available in the demo yet">
        This demo has no online shop, so there are no shop orders to show here. Try one of the shop demos (toys, grocers, mall, pharmacy or electronics) to see online orders, or sign in with a real account to take and manage them.
      </Banner>
    </div>
  );
}

/** Renders its children in live mode and in a demo outlet that has a shop. Keeps shop queries from ever being created in the classic demo. */
export function LiveOnly({ children, title }: { children: ReactNode; title?: string }) {
  const { mode } = useSession();
  const demoShop = useDemoShopOutlet();
  return shopAdminAvailable(mode, demoShop) ? <>{children}</> : <DemoShopUnavailable title={title} />;
}
