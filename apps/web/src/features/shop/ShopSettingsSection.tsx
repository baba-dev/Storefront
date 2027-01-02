import { shopAdminAvailable } from './ShopAdminGate';
import { useDemoShopOutlet } from './useDemoOutlet';
import type { DemoShopSlug } from '../../lib/demo-shop-slugs';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Store } from 'lucide-react';
import { Banner, Button, Field, Input, LoadingBlock, Panel, Select, StatusBadge, Switch, Textarea, useToast } from '@storefront/ui';
import type { ShopSettings, ShopSettingsInput } from '@storefront/contracts';
import { shopAdminApi } from '../../api/shop-admin';
import { StorefrontApiError } from '../../lib/api';
import { describeError } from '../../lib/errors';
import { minorDigits, parseMajor } from '../../lib/money';
import { useMoney } from '../../components/useMoney';
import { ErrorPanel } from '../../components/QueryBoundary';
import { useSession } from '../../state/session';
import { SHOP_SETTINGS_KEY } from './shop-keys';
import './shop-admin.css';

// Mirror the server's limits (packages/contracts shopSettingsInputSchema). The server stays the authority.
const UPI_ID = /^[\w.\-]{2,256}@[a-zA-Z]{2,64}$/;
const LIMITS = { payee: 80, heroTitle: 80, heroTagline: 160, contact: 2000, policy: 8000, lowStock: 1000 };

/**
 * Settings → Shop. Owner and manager only. In a demo outlet the same form is shown read-only, because the demo shop's settings are fixed;
 * the classic demo has no shop, so it says so instead of pretending.
 */
export function ShopSettingsSection() {
  const { mode, can } = useSession();
  const demoShop = useDemoShopOutlet();
  if (!shopAdminAvailable(mode, demoShop)) return <Panel title="Online shop"><Banner tone="demo" title="Not available in the demo yet">This demo has no online shop. Try one of the shop demos, or sign in with a real account to set one up.</Banner></Panel>;
  if (!can('shop:manage')) return <Panel title="Online shop"><Banner tone="info" title="Only owners and managers can change shop settings.">Ask the account owner if the shop needs changing.</Banner></Panel>;
  return <LoadedSettings demoShop={mode === 'demo' ? demoShop : null} />;
}

function LoadedSettings({ demoShop }: { demoShop: DemoShopSlug | null }) {
  const q = useQuery({ queryKey: SHOP_SETTINGS_KEY, queryFn: () => shopAdminApi.getSettings() });
  if (q.isPending) return <Panel title="Online shop"><LoadingBlock rows={5} label="Loading shop settings" /></Panel>;
  if (q.isError) return <Panel title="Online shop"><ErrorPanel error={q.error} onRetry={() => void q.refetch()} /></Panel>;
  return <SettingsForm initial={q.data} demoShop={demoShop} />;
}

function SettingsForm({ initial, demoShop }: { initial: ShopSettings; demoShop: DemoShopSlug | null }) {
  const { me } = useSession();
  const { currency, locale } = useMoney();
  const qc = useQueryClient();
  const toast = useToast();
  const digits = minorDigits(currency, locale);
  const major = (minor: number) => (minor / 10 ** digits).toFixed(digits);

  const [enabled, setEnabled] = useState(initial.enabled);
  const [storeId, setStoreId] = useState(initial.storeId);
  const [fee, setFee] = useState(major(initial.deliveryFeeMinor));
  const [freeOn, setFreeOn] = useState(initial.freeDeliveryOverMinor !== null);
  const [freeOver, setFreeOver] = useState(initial.freeDeliveryOverMinor !== null ? major(initial.freeDeliveryOverMinor) : '');
  const [pickup, setPickup] = useState(initial.pickupEnabled);
  const [cod, setCod] = useState(initial.codEnabled);
  const [upiOn, setUpiOn] = useState(initial.upiId !== null);
  const [upiId, setUpiId] = useState(initial.upiId ?? '');
  const [payee, setPayee] = useState(initial.upiPayee ?? '');
  const [heroTitle, setHeroTitle] = useState(initial.heroTitle);
  const [heroTagline, setHeroTagline] = useState(initial.heroTagline);
  const [contact, setContact] = useState(initial.contactText);
  const [policy, setPolicy] = useState(initial.policyText);
  const [lowStock, setLowStock] = useState(String(initial.lowStockThreshold));
  const [busy, setBusy] = useState(false);
  const savedRef = useRef<HTMLSpanElement>(null);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);

  const feeMinor = parseMajor(fee, currency, locale);
  const freeMinor = freeOn ? parseMajor(freeOver, currency, locale) : null;
  const upiValue = upiId.trim();
  const upiBad = upiOn && !UPI_ID.test(upiValue);
  const lowN = Number(lowStock);
  const lowBad = !/^\d+$/.test(lowStock.trim()) || lowN > LIMITS.lowStock;
  const noWayToOrder = enabled && !pickup && !cod && !(upiOn && !upiBad);
  const amountHint = `Enter an amount like ${digits ? '40.50' : '40'} in ${currency}.`;

  const body: ShopSettingsInput | null = feeMinor === null || (freeOn && freeMinor === null) || upiBad || lowBad ? null : {
    enabled, storeId, deliveryFeeMinor: feeMinor, freeDeliveryOverMinor: freeOn ? freeMinor : null, pickupEnabled: pickup, codEnabled: cod,
    upiId: upiOn ? upiValue : null, upiPayee: upiOn && payee.trim() ? payee.trim() : null, heroTitle: heroTitle.trim(), heroTagline: heroTagline.trim(), contactText: contact.trim(), policyText: policy.trim(), lowStockThreshold: lowN,
  };
  const { updatedAt: _u, ...savedBody } = initial;
  const changed = !body || JSON.stringify(body) !== JSON.stringify({ ...savedBody, contactText: savedBody.contactText.trim(), policyText: savedBody.policyText.trim() });
  const canSave = !!body && changed && !noWayToOrder && !busy;

  const save = async () => {
    if (!body || busy) return;
    setBusy(true); setError(null);
    try {
      const saved = await shopAdminApi.saveSettings(body);
      qc.setQueryData(SHOP_SETTINGS_KEY, saved);
      void qc.invalidateQueries({ queryKey: ['catalog'] });
      window.setTimeout(() => savedRef.current?.focus(), 0); // the Save button is about to be disabled
      toast.show(saved.enabled ? 'Shop settings saved. Your shop is open.' : 'Shop settings saved. Your shop is closed.');
    } catch (e) {
      if (e instanceof StorefrontApiError && e.code === 'SHOP_ALREADY_ENABLED') setError({ title: 'Your shop could not be opened', message: 'Another shop is already enabled on this deployment. Only one shop can be open at a time, so close that one first.' });
      else { const f = describeError(e); setError({ title: f.title, message: f.message }); }
    } finally { setBusy(false); }
  };
  const link = `${window.location.origin}${demoShop ? `/shop/demo/${demoShop}` : '/shop'}`;
  const copy = async () => { try { await navigator.clipboard.writeText(link); toast.show('Shop link copied'); } catch { toast.show('Could not copy. Select the link and copy it by hand.', 'danger'); } };
  const stores = me?.stores ?? [];

  return (
    <fieldset className="shop-settings-fieldset" disabled={demoShop !== null}>
    <div className="stack">
      {demoShop ? (
        <Banner tone="demo" title="Demo settings: changes are not kept">
          These are the settings of the demo shop, shown for reference. <a className="link" href={`/shop/demo/${demoShop}`}>Open the demo shop</a> to see how shoppers use it.
        </Banner>
      ) : null}
      <Panel title="Online shop" description="A public page where shoppers browse your products and place orders. You confirm payment by hand; stock is held for each order." actions={<StatusBadge tone={initial.enabled ? 'success' : 'neutral'}>{initial.enabled ? 'Open' : 'Closed'}</StatusBadge>}>
        <div className="stack">
          {error ? <Banner tone="danger" title={error.title}>{error.message}</Banner> : null}
          <Switch checked={enabled} disabled={busy} onChange={(e) => setEnabled(e.target.checked)} label="Shop is open" />
          {initial.enabled ? (
            <div className="shop-link-row"><code>{link}</code><Button size="sm" variant="secondary" icon={<Copy size={16} aria-hidden />} onClick={() => void copy()}>Copy shop link</Button></div>
          ) : (
            <Banner tone="info" title="Your shop is closed">Nobody can see your products or place orders at {link} until you open it. Orders already placed stay in Online orders. Turn on “Shop is open” and save when you are ready.</Banner>
          )}
          {enabled !== initial.enabled ? <span className="sf-hint">{enabled ? 'The shop opens when you save.' : 'The shop closes when you save. Shoppers will see that it is closed.'}</span> : null}
          <span className="sf-hint">The shop uses your business name. Choose which products appear on each product's page under Products.</span>
          {stores.length > 1 ? (
            <Field label="Sell stock from" hint="Orders reserve and release stock in this store."><Select value={storeId} disabled={busy} onChange={(e) => setStoreId(e.target.value)}>{stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          ) : null}
        </div>
      </Panel>
      <Panel title="Shop front page" description="The first words shoppers see, beside the animated shopfront.">
        <div className="stack">
          <Field label="Headline" hint={`Leave empty to welcome shoppers with your business name. ${heroTitle.length}/${LIMITS.heroTitle}`}><Input value={heroTitle} maxLength={LIMITS.heroTitle} disabled={busy} onChange={(e) => setHeroTitle(e.target.value)} /></Field>
          <Field label="Tagline" hint={`One short line under the headline. ${heroTagline.length}/${LIMITS.heroTagline}`}><Input value={heroTagline} maxLength={LIMITS.heroTagline} disabled={busy} onChange={(e) => setHeroTagline(e.target.value)} /></Field>
        </div>
      </Panel>
      <Panel title="Delivery and pickup" description="How shoppers can receive their order.">
        <div className="stack">
          <div className="shop-settings-grid">
            <Field label={`Delivery fee (${currency})`} error={feeMinor === null ? amountHint : null} hint="A flat fee added to every delivery order. Use 0 for free delivery."><Input inputMode="decimal" value={fee} disabled={busy} onChange={(e) => setFee(e.target.value)} /></Field>
            <div className="stack" style={{ gap: 8 }}>
              <Switch checked={freeOn} disabled={busy} onChange={(e) => setFreeOn(e.target.checked)} label="Free delivery over an amount" />
              {freeOn ? <Field label={`Free delivery over (${currency})`} error={freeMinor === null ? amountHint : null} hint="Orders at or above this subtotal pay no delivery fee."><Input inputMode="decimal" value={freeOver} disabled={busy} onChange={(e) => setFreeOver(e.target.value)} /></Field> : null}
            </div>
          </div>
          <Switch checked={pickup} disabled={busy} onChange={(e) => setPickup(e.target.checked)} label="Pickup in store" />
          <Field label="Contact and pickup details" hint={`Shown to shoppers: phone, opening hours, where and when to collect. ${contact.length}/${LIMITS.contact}`}><Textarea value={contact} maxLength={LIMITS.contact} disabled={busy} onChange={(e) => setContact(e.target.value)} style={{ minHeight: 96 }} /></Field>
        </div>
      </Panel>
      <Panel title="Payment options" description="Shoppers say how they plan to pay. Nothing is charged online: you confirm each payment yourself once the money has arrived.">
        <div className="stack">
          <Switch checked={upiOn} disabled={busy} onChange={(e) => setUpiOn(e.target.checked)} label="Accept UPI" />
          {upiOn ? (
            <div className="shop-settings-grid">
              <Field label="UPI id" error={upiBad ? 'Enter a UPI id like name@bank.' : null} hint="Shoppers are shown a link to pay this id."><Input value={upiId} autoCapitalize="none" spellCheck={false} disabled={busy} onChange={(e) => setUpiId(e.target.value)} /></Field>
              <Field label="Payee name" hint="The name shown in the shopper's UPI app."><Input value={payee} maxLength={LIMITS.payee} disabled={busy} onChange={(e) => setPayee(e.target.value)} /></Field>
            </div>
          ) : null}
          <Switch checked={cod} disabled={busy} onChange={(e) => setCod(e.target.checked)} label="Cash on delivery" />
          <span className="sf-hint">Shoppers who collect in store pay at pickup, so that option follows “Pickup in store”.</span>
          {noWayToOrder ? <Banner tone="warn" title="Turn on at least one way to order">An open shop needs pickup, cash on delivery or UPI. Turn one on, or close the shop.</Banner> : null}
        </div>
      </Panel>
      <Panel title="Policies and stock" description="What shoppers read before ordering.">
        <div className="stack">
          <Field label="Shop policies" hint={`Returns, delivery times and anything else shoppers should know. ${policy.length}/${LIMITS.policy}`}><Textarea value={policy} maxLength={LIMITS.policy} disabled={busy} onChange={(e) => setPolicy(e.target.value)} style={{ minHeight: 120 }} /></Field>
          <Field label="Show “low stock” at or below" error={lowBad ? `Enter a whole number from 0 to ${LIMITS.lowStock}.` : null} hint="Shoppers see a low-stock note, never your exact count."><Input inputMode="numeric" value={lowStock} disabled={busy} onChange={(e) => setLowStock(e.target.value)} style={{ maxWidth: 160 }} /></Field>
        </div>
      </Panel>
      {demoShop ? null : (
        <div className="row">
          <Button loading={busy} disabled={!canSave} icon={<Store size={18} aria-hidden />} onClick={() => void save()}>Save shop settings</Button>
          <span ref={savedRef} tabIndex={-1} role="status" className="muted" style={{ outline: 'none' }}>{!changed && !busy ? 'No unsaved changes' : ''}</span>
        </div>
      )}
    </div>
    </fieldset>
  );
}
