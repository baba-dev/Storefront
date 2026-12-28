# Demo shops for every demo outlet Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each of the five demo outlets (toys, grocers, mall, pharmacy, electronics) its own demo shop at `/shop/demo/<slug>` whose orders appear in that outlet's merchant demo under Online orders, where they can be confirmed (creating a demo sale) or cancelled.

**Architecture:** A small shared module keeps demo shop orders in `localStorage` (per outlet, 24 h expiry). The browser-only shop adapter writes to it; the in-memory merchant demo service reads it, reserves and releases stock idempotently from it, and implements the same shop-admin methods the live screens already call. The live screens switch between the live client and the demo one through one new `shopAdminApi` indirection. Nothing in this plan touches the Worker, D1 or any live endpoint.

**Tech Stack:** React 19, react-router 7, TanStack Query, Vite, Vitest, Playwright; `@storefront/contracts` shop types.

**Spec:** `docs/superpowers/specs/2026-12-28-demo-shops-design.md` (extends `2026-12-26-online-shop-design.md`).

## Global Constraints

- No migrations, no Worker or API changes, no new public endpoints. The live deployment still serves exactly one shop, bound to one organization.
- Demo mode comes ONLY from the URL prefix `/shop/demo`. A demo visitor never reaches a real shop endpoint, and `/shop` never reaches the demo adapter.
- Zero `/api/` requests during a full demo flow, for every outlet (shop and merchant demo both).
- `upiUri` stays `null` in every demo order. No emails from the demo.
- Demo storage keys are `shop-demo-*` and never collide with live keys. Orders: `shop-demo-orders:v1:<slug>`, capped at 50 per outlet, expire after 24 hours.
- The "DEMO SHOP: orders are not real" banner is present in every shop state: loading, error, closed, not-found, every page.
- The live `/shop` bundle must not grow; each outlet's catalogue loads only for its own slug (one dynamic import per outlet).
- Money is integer minor units. Pricing in the demo uses `estimateLine` from `apps/web/src/shop/pricing.ts`.
- Accessibility and look rules of the online shop design still apply: 44px targets, focus never hidden, true dark mode, axe clean.
- Commit messages end with exactly these two lines, and contain no model identifiers anywhere else:
  `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` / `Claude-Session: https://claude.ai/code/session_018caQbzRvDpXBqugKZc4sbr`

## Review Focus

Each line gets its test in the task that owns the code.

1. Browser storage is blocked, full or holds corrupt JSON: the shop still takes an order in memory, the merchant demo shows an empty list, nothing throws. (Task 1)
2. Reload and double-submit: the same Idempotency-Key after a reload returns the same order, not a second one. (Task 3)
3. Orders older than 24 h and beyond the 50-per-outlet cap disappear, and a Reset demo clears them. (Tasks 1, 5)
4. Confirming payment twice, or confirming then cancelling, never creates two sales or releases stock twice; stock never goes negative. (Task 4)
5. `/shop/demo`, `/shop/demo/` and `/shop/demo/<unknown>`: the first two go to the toys shop, the third shows the demo not-found page with the banner, and none of them ever uses the live client. (Task 3)

---

### Task 1: Shared demo order store

**Files:**
- Create: `apps/web/src/lib/demo-shop-orders.ts`
- Test: `apps/web/src/lib/demo-shop-orders.test.ts`

**Interfaces:**
- Consumes: `ShopOrderStatusValue`, `ShopPaymentState`, `ShopPaymentPreference`, `ShopFulfilment`, `ShopAddress` from `@storefront/contracts`.
- Produces (everything below is exported from `demo-shop-orders.ts`; it imports nothing from register, api or shop code):
  - `type DemoShopSlug = 'toys' | 'grocers' | 'mall' | 'pharmacy' | 'electronics'`, `const DEMO_SHOP_SLUGS: readonly DemoShopSlug[]`, `isDemoShopSlug(s: string): s is DemoShopSlug`
  - `type DemoShopOrderItem = { sku: string; name: string; quantity: number; unitPriceMinor: number; lineTotalMinor: number; taxMode: 'inclusive' | 'exclusive'; taxRateBps: number; taxMinor: number; taxableMinor: number }`
  - `type DemoShopOrder = { code: string; statusToken: string; idempotencyKey: string; slug: DemoShopSlug; createdAt: number; updatedAt: number; status: ShopOrderStatusValue; paymentState: ShopPaymentState; paymentPreference: ShopPaymentPreference; fulfilment: ShopFulfilment; customerName: string; customerPhone: string; customerEmail: string | null; address: ShopAddress | null; items: DemoShopOrderItem[]; subtotalMinor: number; deliveryFeeMinor: number; totalMinor: number; saleOrderId: string | null; cancelReason: string | null }` (timestamps are Unix milliseconds)
  - `const DEMO_ORDER_TTL_MS = 86_400_000`, `const DEMO_ORDER_CAP = 50`
  - `listDemoShopOrders(slug): DemoShopOrder[]` (newest first, expired entries dropped), `getDemoShopOrder(slug, code): DemoShopOrder | null`, `saveDemoShopOrder(order): void` (insert or replace by `code`, then prune), `clearDemoShopOrders(slug?: DemoShopSlug): void` (no slug clears all five), `subscribeDemoShopOrders(slug, cb: () => void): () => void` (fires for writes in this tab and for the `storage` event from other tabs; returns the unsubscribe)

- [ ] **Step 1: Write the failing tests** in `demo-shop-orders.test.ts` (use `vi.useFakeTimers()` for time):
  - `saves and lists newest first per outlet`: two orders in `toys`, one in `grocers`; `listDemoShopOrders('toys')` returns the two, newest first, and never the grocers one.
  - `drops orders older than 24 hours`: save at t0, advance 24 h + 1 s, list is empty.
  - `keeps only the newest 50`: save 51, list length is 50 and the oldest code is gone.
  - `clear removes one outlet or all`.
  - `subscribe fires on a local save and on a storage event, and stops after unsubscribe`.
  - `survives blocked storage`: stub `Storage.prototype.setItem` and `getItem` to throw; save then list returns the order from memory and nothing throws.
  - `survives corrupt json`: `localStorage.setItem('shop-demo-orders:v1:toys', '{not json')`; list returns `[]` and a later save works.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web exec vitest run src/lib/demo-shop-orders.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement the module.** One `readAll(slug)` / `writeAll(slug, orders)` pair around `localStorage` with a per-slug in-memory fallback used whenever storage throws; every read prunes expired and over-cap entries. Notify subscribers through a module-level listener set plus a `window` `storage` listener filtered on the key.
- [ ] **Step 4: Run** the same command. Expected: PASS. Also run `pnpm --filter @storefront/web typecheck`.
- [ ] **Step 5: Commit** `add the shared demo shop order store`.

---

### Task 2: Per-outlet demo catalogues

**Files:**
- Create: `apps/web/src/shop/demo-catalogues/shared.ts`, `toys.ts`, `grocers.ts`, `mall.ts`, `pharmacy.ts`, `electronics.ts`, `index.ts`
- Delete: `apps/web/src/shop/demo-catalogue.ts` (its toys content moves into `toys.ts`; update its importers in Task 3)
- Test: `apps/web/src/shop/demo-catalogues/catalogues.test.ts`

**Interfaces:**
- Consumes: `DemoShopSlug` from Task 1; `ShopCategory`, `ShopConfig`, `ShopProduct`, `ShopStockState` from `@storefront/contracts`.
- Produces:
  - `type DemoCatalogue = { name: string; config: ShopConfig; categories: ShopCategory[]; products: ShopProduct[]; skuByVariantId: Record<string, string> }`
  - `loadDemoCatalogue(slug: DemoShopSlug): Promise<DemoCatalogue>` in `index.ts`, one dynamic import per slug.
  - `shared.ts`: the id helper and `product()` builder from the old file, extended so each variant carries its register SKU and fills `skuByVariantId`.

- [ ] **Step 1: Write the failing test** `catalogues.test.ts`, looping over the five slugs:
  - `every shop variant matches the outlet's register demo`: build the profile with `loadDemoProfile(slug)` then `.build(new Date('2026-12-28T00:00:00Z'))` (from `apps/web/src/api/demo/profiles`); for every catalogue variant find the seed variant by `skuByVariantId[variant.id]`; expect the SKU to exist, the product name to equal the seed product name, and `priceMinor` to equal the seed `priceMinor`.
  - `register-only items are shown as store-only`: every seed variant that is a bundle, serial- or batch-tracked or weighted is either absent from the shop or has `sellable: false`.
  - `each catalogue has between 10 and 14 products in at least 2 categories, with at least one low-stock, one out-of-stock and one not-sellable variant`.
  - `config.name ends with " (demo)" and mentions no real payment details`.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web exec vitest run src/shop/demo-catalogues`. Expected: FAIL.
- [ ] **Step 3: Implement.** Toys keeps today's twelve products (add the register SKUs). For each other outlet pick 10 to 14 products from that outlet's seed (read `profiles/<slug>.ts`), keep names and prices identical, write one-sentence shop descriptions, and use an outlet-fitting `ShopConfig` (delivery fee, free-over amount, pickup, COD, UPI flags, contact and policy text saying plainly that this is a demonstration). Grocers, pharmacy and electronics must include a few register-only items as `sellable: false`. Variant stock states come from the catalogue (`in_stock`, `low`, `out`).
- [ ] **Step 4: Run** the test again. Expected: PASS.
- [ ] **Step 5: Commit** `add a demo shop catalogue for every demo outlet`.

---

### Task 3: Demo shop routing, adapter and pages

**Files:**
- Modify: `apps/web/src/shop/shop-mode.ts`, `shop/entry.tsx`, `shop/ShopApp.tsx`, `shop/shop-context.tsx`, `shop/demo-adapter.ts`, `shop/components/DemoBanner.tsx`, `shop/pages/OrderPage.tsx`, `shop/pages/CheckoutPage.tsx` (demo hint text only), `shop/ShopLayout.tsx` (pass the slug to the banner), and every importer of the deleted `demo-catalogue.ts`
- Modify tests: `shop/shop-mode.test.ts`, `shop/demo-adapter.test.ts`, `shop/demo-shop.test.tsx`, `shop/entry.test.tsx`
- Modify e2e: `apps/web/e2e/demo-shop.spec.ts`

**Interfaces:**
- Consumes: Task 1 store, Task 2 `loadDemoCatalogue` and `DemoCatalogue`.
- Produces:
  - `shop-mode.ts`: `parseDemoPath(pathname: string): { slug: DemoShopSlug } | { slug: null; bare: boolean }` (`bare` is true for `/shop/demo` and `/shop/demo/`); `shopBasename(mode: ShopMode, slug?: DemoShopSlug): string` returns `/shop/demo/<slug>` for demo; `selectShopMode` is unchanged.
  - `createDemoShop(slug: DemoShopSlug, catalogue: DemoCatalogue): { api: ShopApi }` in `demo-adapter.ts` (no module-level singleton any more).
  - `DemoControls = { slug: DemoShopSlug; outletName: string }` (replaces `{ simulateConfirm }`).
  - `ShopApp` props: `{ demo?: { slug: DemoShopSlug; api: ShopApi; outletName: string } }`.

- [ ] **Step 1: Record the bundle baseline.** Run `pnpm --filter @storefront/web build` and write down the gzip size of the shop entry chunk (the one `shop/entry.tsx` produces) in the commit message of this task.
- [ ] **Step 2: Write failing tests:**
  - `shop-mode.test.ts` `parseDemoPath`: `/shop/demo` and `/shop/demo/` give `{ slug: null, bare: true }`; `/shop/demo/grocers/products` gives `{ slug: 'grocers' }`; `/shop/demo/nope` gives `{ slug: null, bare: false }`; `/shop/demograph` is live mode.
  - `demo-adapter.test.ts`: for each of the five slugs `placeOrder` writes a `DemoShopOrder` to the store with status `new`, payment state awaiting, `upiUri: null`, items carrying the register SKU, tax fields from `estimateLine`, and a `DEMO-` prefixed code; `orderStatus` reads back from the store (so a second adapter instance, standing in for a reload, finds the same order); replaying the same `idempotencyKey` after a reload returns the same code and creates no second record; sold-out and store-only variants reject exactly like today (`STOCK_CONFLICT`, `ITEM_UNAVAILABLE`); a merchant-side change to the stored order (status `confirmed`) shows up in `orderStatus`.
  - `demo-shop.test.tsx`: banner present on loading, error and not-found; `/shop/demo/grocers` shows the grocers shop name; `/shop/demo/nope` shows the demo not-found page with the banner and never calls `fetch`; the order page offers a link to `/demo/<slug>?next=/online-orders` and no longer has the "Simulate shop confirming payment" button; the checkout shows a line telling visitors to use made-up details.
  - `entry.test.tsx`: `/shop/demo` calls `location.replace('/shop/demo/toys')`; a live `/shop` path never imports the adapter or a catalogue.
- [ ] **Step 3: Run** `pnpm --filter @storefront/web exec vitest run src/shop`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - `entry.tsx`: demo branch parses the path; bare path redirects to `/shop/demo/toys`; unknown slug renders a small `DemoNotFound` (banner plus a "See all demos" link to `/demo`); a valid slug awaits `loadDemoCatalogue(slug)` and `import('./demo-adapter')`, builds the adapter and renders `ShopApp` with it. Live path unchanged.
  - `demo-adapter.ts`: replace the in-memory maps with the Task 1 store, reuse the existing validation and pricing, take `config` and variants from the catalogue, and store `sku` per line from `skuByVariantId`. Idempotency lookup is `listDemoShopOrders(slug).find(o => o.idempotencyKey === key)`.
  - `OrderPage`: demo panel text says orders are kept in this browser for 24 hours and shows the link described above; the order query refetches when `subscribeDemoShopOrders` fires; the not-found copy no longer says "gone on reload".
  - `DemoBanner`: takes `slug`; shows "Open the register demo" (`/demo/<slug>`) and "All demos" (`/demo`) as normal anchors. Keep the existing banner text and role.
  - Update the existing e2e `demo-shop.spec.ts` to the new URL (`/shop/demo/toys`) and drop the simulated-confirmation steps; the merchant half is covered in Task 6.
- [ ] **Step 5: Run** the vitest command again, then `pnpm --filter @storefront/web typecheck`, then `pnpm --filter @storefront/web build` and compare the shop entry chunk to the baseline: it must not be larger. Expected: all pass.
- [ ] **Step 6: Commit** `serve a demo shop per outlet from the shared order store`.

---

### Task 4: Merchant demo shop-admin service

**Files:**
- Create: `apps/web/src/api/demo/shop-admin.ts`
- Modify: `apps/web/src/api/demo/service.ts` (wire-up only: expose `demoShopAdmin`, call the sync at the top of `run()`, add `shopReserved` to the `DB` type)
- Test: `apps/web/src/api/demo/shop-admin.test.ts`

**Interfaces:**
- Consumes: Task 1 store; `AdminShopOrder`, `AdminShopOrderDetail`, `AdminShopOrderPage`, `ConfirmPaymentMethod` from `features/shop/shop-admin-types.ts`; `ShopSettings`, `ShopSettingsInput`, `ShopOrderStatusValue` from `@storefront/contracts`; `Order`, `OrderLine`, `Payment` from `api/types.ts`.
- Produces:
  - `type ShopAdminApi = typeof shopAdminApi` (import the live object from `api/live.ts`; its shape is the contract: `getSettings`, `saveSettings`, `listOrders`, `getOrder`, `setStatus`, `cancel`, `confirmPayment`).
  - `type DemoShopAdminHost = { outlet(): DemoSlug; variantBySku(sku: string): { variantId: string; trackStock: boolean } | null; moveStock(variantId: string, delta: number, reason: 'shop_reserve' | 'shop_release', ref: string): void; addSale(order: Order): void; nextOrderNumber(): string; currency(): string; storeId(): string; reserved: Record<string, 'reserved' | 'released'>; idem: Record<string, { orderId: string }> }`
  - `createDemoShopAdmin(host: DemoShopAdminHost): ShopAdminApi & { syncReservations(): void }`
  - `service.ts` exports `demoShopAdmin` (built over its private `db`).

- [ ] **Step 1: Read** `apps/api/src/shop-order-admin.ts` and `apps/api/src/shop-orders.ts` and copy their rules: allowed status transitions and their error codes and statuses, what confirm-payment writes (sale lines, tax, payment row, delivery fee handling), cancel preconditions. The demo must behave the same way, with ids equal to the order `code`.
- [ ] **Step 2: Write failing tests** with a fake host and the real store (fake storage as in Task 1):
  - `syncReservations takes stock once per open order`: two syncs on one order call `moveStock(variantId, -qty, 'shop_reserve', code)` once; an item whose SKU does not resolve is listed but moves nothing.
  - `cancel releases stock once`: cancelling then syncing twice calls `moveStock(+qty, 'shop_release')` once; cancelling again is a 409 with the live error code.
  - `confirmPayment creates exactly one sale`: two calls with the same `idempotencyKey`, and a second call with a new key, all return the same `orderId`; `addSale` is called once; the sale's lines, tax and payment (`manual_upi` or `cash`, matching the chosen method) equal the stored items; the order moves to the confirmed state; stock is not moved a second time.
  - `confirm after cancel is rejected` with the live code.
  - `listOrders filters by status and pages with a cursor`, newest first; `getOrder` of an unknown id is `NOT_FOUND` 404.
  - `stock never goes negative`: with on-hand lower than the ordered quantity the reservation clamps at zero.
  - `getSettings returns fixed demo values and saveSettings rejects with 403 DEMO_READ_ONLY`.
  - `a corrupt or empty store lists as an empty page`.
- [ ] **Step 3: Run** `pnpm --filter @storefront/web exec vitest run src/api/demo/shop-admin.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement** `createDemoShopAdmin`. Reservation state lives in `host.reserved` (persisted with the rest of the demo `db` in `sessionStorage`). `syncReservations` reserves open orders not yet marked `reserved` and releases cancelled ones marked `reserved`, idempotently. Confirm marks the stored order and converts the reservation into the sale (no second stock movement), builds the `Order` from the stored lines with `host.nextOrderNumber()`, and records the idempotency key in `host.idem`. Every mutation saves via `saveDemoShopOrder`. In `service.ts` build the host from `db` (`findVariant`, the private `move`, the sale-number helpers used by checkout), add `shopReserved` to `DB` and `fromSeed` (`{}`), and call `syncReservations()` at the top of `run()` only when the active outlet is one of the five shop slugs.
- [ ] **Step 5: Run** the new test and the whole service suite: `pnpm --filter @storefront/web exec vitest run src/api`. Expected: PASS, with no change to existing demo behavior.
- [ ] **Step 6: Commit** `give the merchant demo online orders backed by the shared store`.

---

### Task 5: Merchant demo screens, links and reset

**Files:**
- Create: `apps/web/src/api/shop-admin.ts`, `apps/web/src/features/shop/useDemoOutlet.ts`
- Modify: `apps/web/src/api/live.ts` (export the live object under a second name only if needed), `features/shop/OnlineOrders.tsx`, `OnlineOrderDetail.tsx`, `OrderDialogs.tsx`, `useNewOnlineOrders.ts`, `ShopSettingsSection.tsx`, `ShopAdminGate.tsx`, `features/merchant/Products.tsx` (import only), `features/shell/AppShell.tsx`, `features/merchant/Settings.tsx`, `features/auth/DemoPicker.tsx`, `state/demo-reset.ts`
- Tests: `features/shop/ShopAdminGate.test.tsx` (new), `features/auth/DemoPicker.test.tsx`, `features/shop/ShopSettingsSection.test.tsx`, `state/demo-reset.test.ts` (new if absent)

**Interfaces:**
- Consumes: Task 4 `demoShopAdmin`; Task 1 `clearDemoShopOrders`, `subscribeDemoShopOrders`, `isDemoShopSlug`.
- Produces:
  - `api/shop-admin.ts`: `shopAdminApi: ShopAdminApi`, which calls the live client unless `sessionStorage.getItem(DEMO_FLAG_KEY)` is set, in which case it dynamically imports `./demo/service` and calls `demoShopAdmin`. The five screens and `Products.tsx` import it from here instead of from `api/live`.
  - `useDemoOutlet(): DemoSlug | null` (null outside demo mode; resolved from `loadDemoControls().profileSlug()`), and `useDemoShopOutlet(): DemoShopSlug | null` (null for `classic` and for live).

- [ ] **Step 1: Write failing tests:**
  - `ShopAdminGate`: in demo mode on `toys`, `LiveOnly` renders its children; on `classic` it renders `DemoShopUnavailable`; in live mode it renders children.
  - `AppShell` nav: demo + `toys` shows "Online orders" in the nav; demo + `classic` does not; live behavior is unchanged.
  - `useNewOnlineOrders`: enabled for a demo shop outlet, still disabled for `classic`.
  - `ShopSettingsSection` in demo: renders the form disabled with a demo banner and no Save button.
  - `DemoPicker`: every card has a "Visit the demo shop" link to `/shop/demo/<slug>` (normal anchor), and the existing demo-shop link test is updated to the toys card.
  - Route `/demo/:slug?next=/online-orders` lands on `/online-orders` after entering; `next=//evil.example` and `next=https://x` are ignored and land on `/pos`.
  - `resetDemoShop` and the "Exit demo" action call `clearDemoShopOrders` for the active outlet.
  - A `storage` event for the outlet's key invalidates the `['shop-orders']`, `['shop-order']` and `NEW_ORDERS_KEY` queries.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web exec vitest run src/features src/state`. Expected: FAIL.
- [ ] **Step 3: Implement.** Replace the demo-hiding rules named in the tests (nav filter and its comment in `AppShell`, `LiveOnly`, `useNewOnlineOrders`'s `mode === 'live'` check, the Settings tab condition at `Settings.tsx` line ~416, and the demo branch of `ShopSettingsSection`) with "live, or a demo outlet that has a shop". Add a "Open this outlet's demo shop" link (normal anchor to `/shop/demo/<slug>`) to the Online orders page header when in demo. Subscribe once in `AppShell` while in a shop outlet demo. `DemoRoute` in `DemoPicker.tsx` reads `?next=` and accepts only a single-slash internal path.
- [ ] **Step 4: Run** the vitest command again plus `pnpm --filter @storefront/web typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `show online orders in the demo outlets and link them to their shops`.

---

### Task 6: End-to-end proof, docs and release notes

**Files:**
- Create: `apps/web/e2e/demo-shops.spec.ts`
- Modify: `docs/deployment.md` (the sentence about `/shop/demo`), `README.md` (the shop paragraph), wherever `grep -rn "shop/demo" docs README.md` finds the old single-demo description

**Interfaces:**
- Consumes: everything above.
- Produces: the proof that the whole loop works for all five outlets and never calls the API.

- [ ] **Step 1: Write the spec** `demo-shops.spec.ts`, parametrised over `['toys','grocers','mall','pharmacy','electronics']`. Each case, with `page.on('request')` recording any request whose path starts with `/api/` (must end empty):
  1. Open `/shop/demo/<slug>`, see the "DEMO SHOP: orders are not real" banner and the outlet's name, add a sellable item, check out with made-up details (UPI), and read the demo order code.
  2. Open `/demo/<slug>?next=/online-orders`, see the order in the list with status New, open it, confirm payment by UPI, and see it confirmed with a link to the sale.
  3. Open Sales & orders and find the new sale; open the shop order page in a second tab and see it as confirmed.
  4. Place a second order, cancel it from the merchant side with a reason, and see the shop order page show it as cancelled.
  5. Reset demo from Settings: the Online orders list is empty and the shop order page shows not-found.
  Also: `/shop/demo` lands on `/shop/demo/toys`; `/shop/demo/nope` shows the demo not-found page with the banner; at 390 px wide neither the shop nor the Online orders page scrolls sideways.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web exec playwright test e2e/demo-shops.spec.ts e2e/demo-shop.spec.ts e2e/demo-outlets.spec.ts --trace off`. Expected: all pass.
- [ ] **Step 3: Update the docs** to say: each demo outlet has its own shop at `/shop/demo/<slug>`; orders are kept in the visitor's browser for 24 hours and appear under Online orders in that outlet's demo; nothing reaches a real shop.
- [ ] **Step 4: Full checks:** `pnpm typecheck`, `pnpm test`, `pnpm build`, `node --test tests/*.test.mjs` (the same set CI runs), and the route-policy check in `tests/`. Expected: all pass.
- [ ] **Step 5: Commit** `prove the demo shops end to end and document them`.
