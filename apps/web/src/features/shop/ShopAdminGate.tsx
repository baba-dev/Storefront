import type { ReactNode } from 'react';
import { Banner } from '@storefront/ui';
import { PageHead } from '../../components/PageHead';
import { useSession } from '../../state/session';

/** Demo mode has no shop backend. The page says so plainly instead of showing invented orders. */
export function DemoShopUnavailable({ title = 'Online orders' }: { title?: string }) {
  return (
    <div className="page">
      <PageHead art="basket" title={title} />
      <Banner tone="demo" title="Not available in the demo yet">
        The online shop is not part of the demo, so there are no shop orders to show here. Demo mode never contacts a real shop. Sign in with a real account to take and manage online orders.
      </Banner>
    </div>
  );
}

/** Renders its children only in live mode. Keeps live queries from ever being created in the demo. */
export function LiveOnly({ children, title }: { children: ReactNode; title?: string }) {
  const { mode } = useSession();
  return mode === 'demo' ? <DemoShopUnavailable title={title} /> : <>{children}</>;
}
