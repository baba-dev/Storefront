# Online Shop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public, lightweight online shop (browse, cart, guest checkout) for the deployment's single merchant, where orders reserve real stock and the merchant confirms payment by hand.

**Architecture:** Public read-only `/api/v1/shop/*` endpoints plus one rate-limited order-placement endpoint write `shop_orders` and reserve stock through `stock_movements`. Merchant-side `/api/v1/shop-orders*` endpoints manage status and, on payment confirmation, convert the shop order into a normal `orders` + `order_payments` row so reports, receipts and returns work unchanged. The shop UI is a separate lazy entry in `apps/web` (same pattern as `/shared-receipt`), so shoppers never load register code.

**Tech Stack:** Hono on Workers, D1 (append-only SQL migrations), Zod (`packages/contracts`), `packages/domain` (pricing, COGS, permissions), React 19 + react-router 7 + TanStack Query + Tailwind 4, Vitest, Playwright (`apps/web/e2e-worker` for API flows, `apps/web/e2e` for UI).

**Spec:** `docs/superpowers/specs/2026-12-26-online-shop-design.md`

## Global Constraints

- Migrations are append-only; next file is `apps/api/migrations/0052_online_shop.sql`; `tests/migration-immutability.mjs` must pass.
- Money is integer minor units; timestamps are Unix seconds; IDs are UUIDs via `apiId()`; order lines are immutable snapshots.
- Every new route must be added to `tests/route-policy.mjs` (public routes under `public`, merchant routes under the new `shop:manage` permission).
- Public endpoints never accept an organization or store from the request; they resolve the single enabled row in `shop_settings`.
- Server is authoritative for price, delivery fee, tax and stock; the client sends only `variantId` + `quantity`.
- The words "paid" or "payment received" never appear for a shop order until `payment_state='confirmed'`.
- Products default to visible in the shop (`shop_visible` default 1; existing rows backfill to 1); merchant can turn any off (owner decision).
- One change, one branch (`claude/trusting-sagan-wwylpn`): API, migration, contracts and UI together (owner waived the PR-A/PR-B split). Update `docs/api-contract.md` in the same change.
- Demo mode must be unmistakable and never call the live API.
- **v1 scope call (new, from reading `sales.ts`):** checkout COGS, serials, batches, bundles and weighted items are intricate. v1 sells only simple variants (`tracking_mode` none, no batch tracking, not a bundle, no measurement scale). Other variants are listed but show "Available in store" with no add-to-cart. Flagged for owner review.

## Review Focus

- Two shoppers buy the last unit at once: exactly one order succeeds, the other gets `409 STOCK_CONFLICT`; stock never goes negative. (Task 5)
- Same `Idempotency-Key` replayed after a network drop: same order code returned, stock reserved once. (Task 5)
- Merchant double-clicks confirm payment or cancel: one `orders` row / one release only. (Tasks 6, 7)
- A product turned off or made non-sellable after it is in someone's cart: order is rejected with a clear per-line error, not a generic failure. (Task 5)
- Shopper changes a price/total in the request or in localStorage: ignored; the server total wins. (Task 5)

---

### Task 1: Migration 0052 and route policy scaffolding

**Files:**
- Create: `apps/api/migrations/0052_online_shop.sql`
- Modify: `tests/route-policy.mjs`, `packages/domain/src/permissions.ts`, `packages/domain/src/permissions.test.ts`
- Test: `tests/migration-immutability.test.mjs` (existing, must still pass), `packages/domain/src/permissions.test.ts`

**Interfaces:**
- Produces tables: `shop_settings(organization_id PK, enabled, store_id, delivery_fee_minor, free_delivery_over_minor NULL, pickup_enabled, cod_enabled, upi_id NULL, upi_payee NULL, contact_text, policy_text, low_stock_threshold DEFAULT 3, updated_at)` with a unique partial index so at most one row has `enabled=1`; `shop_orders`, `shop_order_items`; columns `products.shop_visible INTEGER NOT NULL DEFAULT 1`, `products.shop_description TEXT`, `products.shop_sort INTEGER`.
- `shop_orders` columns: `id, organization_id, store_id, code (unique, 8 Crockford base32), status CHECK IN ('new','confirmed','packed','shipped','ready','completed','cancelled'), fulfilment CHECK IN ('delivery','pickup'), payment_preference CHECK IN ('upi','cod','pickup'), payment_state CHECK IN ('awaiting','confirmed'), customer_name, customer_phone, customer_email NULL, address_json NULL, currency, subtotal_minor, delivery_fee_minor, total_minor, token_hash, idempotency_key, request_hash, order_id NULL (set on conversion), created_at, updated_at`; unique `(organization_id, idempotency_key)`.
- `shop_order_items`: `id, shop_order_id, variant_id, name_snapshot, sku_snapshot, quantity CHECK>0, unit_price_minor, line_total_minor`.
- Partial unique index on `stock_movements(reason, reference_id, variant_id) WHERE reason IN ('shop_reserve','shop_release')`.
- New permission `'shop:manage'` held by owner and manager only.

- [ ] **Step 1: Write failing tests** — in `permissions.test.ts` assert `can('owner','shop:manage')`, `can('manager','shop:manage')` true and `can('cashier','shop:manage')`, `can('inventory','shop:manage')` false.
- [ ] **Step 2: Run** `pnpm --filter @storefront/domain test` — expect FAIL (unknown permission).
- [ ] **Step 3:** Add `'shop:manage'` to `permissions` and to the manager/owner lists (owner gets all automatically; manager filter already includes it). Write the migration with the shapes above; backfill is implicit via `DEFAULT 1`.
- [ ] **Step 4:** Add to `tests/route-policy.mjs` a `'shop:manage'` group listing `GET /shop-orders`, `GET /shop-orders/:id`, `POST /shop-orders/:id/status`, `POST /shop-orders/:id/confirm-payment`, `POST /shop-orders/:id/cancel`, `GET /shop-settings`, `PUT /shop-settings`; add to `public`: `GET /shop/config`, `GET /shop/categories`, `GET /shop/products`, `GET /shop/products/:id`, `POST /shop/orders`, `GET /shop/orders/:code`.
- [ ] **Step 5:** Apply locally (`pnpm db:local`) and insert one `stock_movements` row with reason `shop_reserve` to prove no CHECK blocks it; if a CHECK on `reason` exists, extend it in the same migration by table rebuild only if unavoidable, otherwise document.
- [ ] **Step 6:** Run `pnpm --filter @storefront/domain test` and `node --test tests/migration-immutability.test.mjs` — expect PASS.
- [ ] **Step 7: Commit** `add online shop schema, permission and route policy entries`.

### Task 2: Shared contracts

**Files:**
- Create: `packages/contracts/src/shop.ts`, `packages/contracts/src/shop.test.ts`
- Modify: `packages/contracts/src/index.ts` (export)

**Interfaces — Produces (Zod schemas + inferred types):**
- `shopStockState = 'in_stock'|'low'|'out'`.
- `ShopVariant {id, name, priceMinor, stock: ShopStockState, sellable: boolean}`; `ShopProduct {id, name, description: string|null, categoryId: string|null, imageUrl: string|null, currency, fromPriceMinor, variants: ShopVariant[]}`; `ShopConfig {name, currency, deliveryFeeMinor, freeDeliveryOverMinor: number|null, pickupEnabled, codEnabled, upiEnabled, contactText, policyText}`.
- `shopOrderRequestSchema {idempotencyKey: uuid, items: {variantId: uuid, quantity: int 1..20}[] (1..30 lines), fulfilment, paymentPreference, customer {name 1..80, phone /^\+?[0-9 ]{7,15}$/, email?}, address? {line1, line2?, city, state?, pincode}, website?: string}` — `address` required when `fulfilment='delivery'` (superRefine); `website` is the honeypot.
- `ShopOrderPlaced {code, statusToken, totalMinor, deliveryFeeMinor, paymentPreference, upiUri: string|null}`; `ShopOrderStatus {code, status, paymentState, fulfilment, items[], totalMinor, deliveryFeeMinor}`.

- [ ] **Step 1: Write failing tests** in `shop.test.ts`: delivery without address fails; pickup without address passes; quantity 0 and 21 fail; bad phone fails; extra price fields are stripped (`.strict()` not required, but parsed output must not contain `priceMinor`).
- [ ] **Step 2:** `pnpm --filter @storefront/contracts exec vitest run` (match how the package's test script is defined) — expect FAIL.
- [ ] **Step 3:** Implement schemas in `shop.ts`; re-export from `index.ts`.
- [ ] **Step 4:** Re-run — expect PASS. **Step 5: Commit** `add shop contracts`.

### Task 3: Public catalogue API

**Files:**
- Create: `apps/api/src/shop-public.ts`, `apps/web/e2e-worker/shop-catalog.spec.ts`
- Modify: `apps/api/src/index.ts` (mount `shopPublic` beside `publicReceipts`), `apps/api/src/index.ts` header middleware

**Interfaces:**
- Produces `shopPublic: Hono<AppEnv>` with `GET /shop/config`, `/shop/categories`, `/shop/products?q=&category=&cursor=&limit=`, `/shop/products/:id`.
- Produces `resolveShop(c: ApiContext): Promise<{organizationId: string; storeId: string; settings: ShopSettingsRow}>` (exported, reused by Tasks 5–7); fails `404 SHOP_DISABLED` when no enabled row.
- Produces `sellableVariant(row): boolean` — true only for tracking_mode none, no batch tracking, not bundle, no measurement scale.
- Stock state: `out` when on-hand ≤ 0 (untracked variants are `in_stock`), `low` when ≤ `low_stock_threshold`, else `in_stock`; exact counts never returned.
- Cache: public GETs send `Cache-Control: public, max-age=60, stale-while-revalidate=300`. The existing `/api/*` middleware forces `no-store` after `next()`; change it to keep a handler-set `Cache-Control`.

- [ ] **Step 1: Write failing worker spec** `shop-catalog.spec.ts` using `registerMerchant`, `createStockedVariant`, `post` from `./support`: (a) before `PUT /shop-settings` enabled, `GET /shop/config` is 404 `SHOP_DISABLED`; (b) after enabling, products appear by default; (c) `PATCH /products/:id` with `shopVisible:false` hides it; (d) response JSON contains no `cost`, `costMinor`, `organizationId`, `sku` supplier fields and no exact quantity; (e) a bundle/serial variant has `sellable:false`; (f) `q=` filters by name; (g) response has public cache header.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web exec playwright test -c playwright.worker.config.ts shop-catalog` — expect FAIL.
- [ ] **Step 3:** Implement routes. Images: `imageUrl` = `/api/v1/shop/media/:assetId` served from a new unauthenticated `GET /shop/media/:id` that only serves assets referenced by a visible product (`products.image_asset_id`), with immutable caching. Add that route to `tests/route-policy.mjs` public list.
- [ ] **Step 4:** Add `shopVisible`, `shopDescription`, `shopSort` to the product PATCH/POST schema in `catalog.ts` (catalog:write permission) and to `GET /products` output.
- [ ] **Step 5:** Re-run spec — expect PASS. **Step 6: Commit** `add public shop catalogue API`.

### Task 4: Shop settings API (merchant)

**Files:**
- Create: `apps/api/src/shop-admin.ts`, `apps/web/e2e-worker/shop-settings.spec.ts`
- Modify: `apps/api/src/index.ts` (mount under the `commerce` router)

**Interfaces:**
- Produces `GET /shop-settings`, `PUT /shop-settings` (permission `shop:manage`, CSRF via existing authenticated mutation rules), audit-logged (`shop.settings_updated`). Body mirrors `ShopConfig` plus `enabled`, `storeId`, `upiId`, `upiPayee`, `lowStockThreshold`.
- Validation: `storeId` must belong to the org; `upiId` matches `^[\w.\-]{2,256}@[a-zA-Z]{2,64}$`; enabling requires at least one of pickup/COD/UPI.

- [ ] **Step 1: Failing spec:** cashier gets 403; manager can save; invalid storeId from another org → 422; enabling with nothing payable → 422; audit entry exists.
- [ ] **Step 2:** run spec, expect FAIL. **Step 3:** implement (upsert on `organization_id`). **Step 4:** run, expect PASS. **Step 5: Commit** `add shop settings API`.

### Task 5: Order placement and stock reservation

**Files:**
- Create: `apps/api/src/shop-orders.ts`, `apps/web/e2e-worker/shop-orders.spec.ts`
- Modify: `apps/api/src/index.ts`, `apps/api/src/types.ts` (add optional `TURNSTILE_SECRET?: string` binding)

**Interfaces:**
- Produces `POST /shop/orders` (public) → 201 `ShopOrderPlaced`; replay same key+payload → 200 same body; same key different payload → 409 `DUPLICATE_IDEMPOTENCY_CONFLICT`. `GET /shop/orders/:code` with header `X-Order-Token` → `ShopOrderStatus` (404 on bad token, never reveals other fields).
- Produces `priceShopLines(rows, items, settings, fulfilment): {lines: PricedLine[]; subtotalMinor; deliveryFeeMinor; totalMinor}` in `shop-orders.ts`, built on the same domain pricing helpers `prepareCheckout` uses (`packages/domain/src/checkout.ts`) so tax rules match the register; delivery fee = 0 for pickup or when subtotal ≥ `free_delivery_over_minor`.
- Stock: one `D1.batch` with, per tracked line, a `stock_movements` insert (`reason='shop_reserve'`, negative delta, `reference_id=shop_order_id`, cost fields from `allocateCogsOutflow` over the line's cost pool, same as the simple-variant branch in `sales.ts`), plus the `shop_orders`/`shop_order_items` inserts. The existing `stock_movement_apply` trigger must reject negative balances; map that failure to `409 STOCK_CONFLICT` naming the variant ids.
- Abuse controls: `throttle(c,'shop-order',ip,5)` (from `security.ts`), honeypot `website` non-empty → silently return a fake 201-shaped response without writing, optional Turnstile verification when `TURNSTILE_SECRET` set. Status token: `randomToken()`, only `sha256` stored.
- UPI link: `upi://pay?pa=<upi_id>&pn=<payee>&am=<total/100 with 2 decimals>&cu=INR&tn=<code>` only when preference is `upi` and settings have a UPI id.

- [ ] **Step 1: Failing spec** `shop-orders.spec.ts` (each its own test): `places order and reserves stock` (stock drops by qty, `GET /inventory` agrees); `ignores client-sent totals` (extra `priceMinor:1` field; response total equals server price); `last unit race` (two parallel posts for stock 1 → exactly one 201, one 409, balance 0); `idempotent replay` (same key twice → same code, stock reduced once); `rejects hidden or non-sellable variant` with 422 `ITEM_UNAVAILABLE` and the variant id in `details`; `free delivery threshold and pickup fee 0`; `honeypot writes nothing`; `rate limit returns 429 on sixth request`; `status requires token`.
- [ ] **Step 2:** run, expect FAIL.
- [ ] **Step 3:** Implement `priceShopLines`, the placement handler and status handler per the Interfaces block.
- [ ] **Step 4:** run, expect PASS. **Step 5: Commit** `add shop order placement with stock reservation`.

### Task 6: Merchant order queue, status changes and cancel

**Files:**
- Modify: `apps/api/src/shop-admin.ts`
- Test: `apps/web/e2e-worker/shop-admin-orders.spec.ts`

**Interfaces:**
- Produces `GET /shop-orders?status=&cursor=` (page shape `{data, page:{cursor}}`), `GET /shop-orders/:id` (with items and customer), `POST /shop-orders/:id/status {status}` allowing only `new→confirmed→packed→(shipped|ready)→completed`, and `POST /shop-orders/:id/cancel {reason}`.
- Cancel (only while `payment_state='awaiting'` and `order_id IS NULL`): in one batch set status `cancelled` and insert one `shop_release` movement per line (positive delta, same unit cost as the reserve). A second cancel returns 200 with no new movements. Confirmed-and-paid orders cannot be cancelled here (409 `ALREADY_PAID`; use the existing returns flow after conversion).
- Audit rows `shop.order_status`, `shop.order_cancelled`.

- [ ] **Step 1: Failing spec:** `cancel releases stock exactly once` (double-call, balance back to original), `illegal status jump returns 409`, `cashier cannot list` (403), `list is scoped to organization`.
- [ ] **Step 2:** run, expect FAIL. **Step 3:** implement. **Step 4:** run, expect PASS. **Step 5: Commit** `add shop order queue, status and cancel`.

### Task 7: Confirm payment and conversion to a normal order

**Files:**
- Modify: `apps/api/src/shop-admin.ts`
- Test: `apps/web/e2e-worker/shop-confirm-payment.spec.ts`

**Interfaces:**
- Produces `POST /shop-orders/:id/confirm-payment {idempotencyKey, method: 'manual_upi'|'cash', reference?: string}` with matching `Idempotency-Key` header. `method` must be one of the order's allowed preferences (UPI order → `manual_upi` or `cash`; COD/pickup → `cash` or `manual_upi`).
- One batch: insert `orders` (`register_session_id NULL`, `cashier_id` = confirming user, `status='completed'`, numbering via `store_counters` exactly as in `sales.ts`), `order_items` (price snapshots from `shop_order_items`; COGS copied from the matching `shop_reserve` movement so stock is not decremented twice), `order_payments` (`status 'confirmed_manual'`, `verification 'cashier_attested'`), `sync_outbox` `sale.completed`, audit `shop.payment_confirmed`; update `shop_orders.payment_state='confirmed'`, `order_id`, and `status='confirmed'` if still `new`.
- Reuse by extracting from `prepareCheckout` any shared statement builders you need into a small helper rather than copying SQL; do not change checkout behaviour.

- [ ] **Step 1: Failing spec:** `confirm creates exactly one completed order with matching totals and payment`; `no extra stock movement is written`; `GET /orders/:id` and `/orders/:id/receipt` work for it; `double confirm returns same order`; `confirm after cancel → 409`; `report totals include the sale` (`GET /reports/summary`); `return of one item restocks via existing /orders/:id/returns`.
- [ ] **Step 2:** run, expect FAIL. **Step 3:** implement. If an existing CHECK on `orders`/`order_payments` rejects the row, add a new additive migration `0053_*` rather than editing 0052 once shipped. **Step 4:** run, expect PASS. **Step 5: Commit** `confirm shop payment and convert to order`.

### Task 8: Order emails

**Files:**
- Modify: `apps/api/src/email.ts`, `apps/api/src/shop-orders.ts`, `apps/api/src/shop-admin.ts`
- Test: `tests/smtp.test.mjs` pattern or a worker spec `shop-email.spec.ts`

**Interfaces:**
- Produces `sendNoticeEmailInBackground(c: ApiContext, to: string, subject: string, text: string): void` (plain text, same provider selection as `sendEmail`; failure is logged and never fails the request).
- Triggers: order placed (code, items, total, payment instructions, status link `APP_BASE_URL + /shop/order/<code>#<token>`), payment confirmed, shipped/ready. Only sent when the customer gave an email.

- [ ] **Step 1: Failing test:** with email configured as in existing SMTP tests, placing an order with email calls the sender once; without email, none; a throwing sender still returns 201. **Step 2:** run, FAIL. **Step 3:** implement. **Step 4:** PASS. **Step 5: Commit** `add shop order notification emails`.

### Task 9: Shop web foundation

**Files:**
- Create: `apps/web/src/shop/ShopApp.tsx`, `apps/web/src/shop/shop-api.ts`, `apps/web/src/shop/cart.ts`, `apps/web/src/shop/cart.test.ts`, `apps/web/src/shop/shop.css`
- Modify: `apps/web/src/main.tsx` (mount `ShopApp` when `location.pathname` starts with `/shop`, lazy-imported, no `SessionProvider`)

**Interfaces:**
- Produces `useCart` (zustand-style store already used in `state/prefs`): `{lines: {variantId: string; quantity: number}[]; add(variantId, qty?): void; setQty(variantId, qty): void; remove(variantId): void; clear(): void}` persisted to `localStorage['shop-cart-v1']`, quantity capped 1..20, ignores corrupt storage.
- Produces `shopApi` with `config()`, `categories()`, `products(params)`, `product(id)`, `placeOrder(body)`, `orderStatus(code, token)` returning contract types, throwing the existing `StorefrontApiError`.
- `ShopApp` routes (own `BrowserRouter`, basename `/shop`): `/`, `/products`, `/p/:id`, `/cart`, `/checkout`, `/order/:code`. Shell: header with search, cart badge, theme toggle (reuse `applyTheme`), footer with contact and policy text.

- [ ] **Step 1: Failing unit tests** in `cart.test.ts`: add merges quantity; cap at 20; setQty 0 removes; corrupt JSON in storage yields empty cart; persists across reload.
- [ ] **Step 2:** `pnpm --filter @storefront/web test -- cart` — FAIL. **Step 3:** implement store, API client, shell, `main.tsx` branch. **Step 4:** PASS. **Step 5:** `pnpm build` and record the shop chunk size gzip in the commit message; the register chunk must not appear in the shop chunk's imports (check with `vite build --report` output or a grep of the emitted chunk graph). **Step 6: Commit** `add shop shell, cart and api client`.

### Task 10: Browse pages

**Files:**
- Create: `apps/web/src/shop/pages/Home.tsx`, `ProductList.tsx`, `ProductPage.tsx`, `components/ProductCard.tsx`, `components/StockBadge.tsx`, plus `ProductCard.test.tsx`

**Interfaces:**
- Consumes `shopApi`, `useCart`, `@storefront/ui` Button/Field/Dialog.
- `ProductList` uses URL params `q`, `category`, `sort` (`price_asc|price_desc|new`), cursor pagination with "Load more".
- `StockBadge({stock})` text: "In stock" / "Only a few left" / "Out of stock" (never a number).
- Non-sellable variants render "Available in store" and no add button; out of stock disables add with `aria-disabled` and explains why.
- Images: `<img loading="lazy" decoding="async" width height>` with fixed aspect ratio to avoid layout shift.

- [ ] **Step 1: Failing component tests:** StockBadge texts; ProductCard shows from-price and "Available in store" for non-sellable; add button disabled when out. **Step 2:** FAIL. **Step 3:** implement pages with Warm Minimal tokens, visible focus rings, 44px touch targets, dark mode. **Step 4:** PASS. **Step 5: Commit** `add shop browse pages`.

### Task 11: Cart, checkout and order status pages

**Files:**
- Create: `apps/web/src/shop/pages/Cart.tsx`, `Checkout.tsx`, `OrderStatus.tsx`, `checkout-model.ts`, `checkout-model.test.ts`

**Interfaces:**
- `checkout-model.ts` exports `buildOrderRequest(form: CheckoutForm, lines: CartLine[], key: string): ShopOrderRequest` and `validateCheckout(form): Record<string,string>` (field → message).
- Checkout generates one `idempotencyKey` per attempt and reuses it across retries after network failure; clears the cart only on 201/200.
- Order page reads `statusToken` from `location.hash`, polls `orderStatus` every 30s, and shows: "Order received. Awaiting payment confirmation" until `paymentState==='confirmed'`; shows UPI link and copyable UPI id for `upi`; never says "paid" before confirmation.
- Errors: `STOCK_CONFLICT`/`ITEM_UNAVAILABLE` highlight the affected lines and let the shopper adjust; `RATE_LIMITED` shows a retry message.

- [ ] **Step 1: Failing tests** for `validateCheckout` (phone, pincode, required address on delivery) and `buildOrderRequest` (contains no price fields). **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS. **Step 5: Commit** `add shop cart, checkout and order status`.

### Task 12: Admin screens

**Files:**
- Create: `apps/web/src/features/shop/OnlineOrders.tsx`, `OnlineOrderDetail.tsx`, `ShopSettingsSection.tsx`, tests alongside
- Modify: `apps/web/src/App.tsx` (routes `online-orders`, `online-orders/:id` through `page('online-orders', …)`), `apps/web/src/state/permissions.ts` (add route key `online-orders` → `shop:manage`), shell nav, `features/merchant/*` Products page (Show in shop toggle, description), Settings page (Shop section)

**Interfaces:**
- Consumes merchant endpoints from Tasks 3, 4, 6, 7 via the existing authenticated client (CSRF handled by `lib/api`).
- Nav item shows a count badge of `status='new'` orders (poll with query `refetchInterval: 60_000`).
- Detail page actions: status stepper, "Confirm payment" dialog (method + reference), "Cancel order" dialog (reason). Copy: "Payment confirmed" only after success.
- Live mode uses the real session; there is no local fake state.

- [ ] **Step 1: Failing component tests:** list renders statuses; confirm dialog disables submit until method chosen and sends one request on double click; cancel hidden after payment confirmed; route hidden for cashier (`canAccess`). **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS. **Step 5: Commit** `add online orders admin screens`.

### Task 13: Demo shop

**Files:**
- Modify: `apps/web/src/api/demo/service.ts` and the toys demo seed; `apps/web/src/features/auth/DemoPicker.tsx` (link "Visit the demo shop")
- Create: `apps/web/src/shop/demo-adapter.ts`, `demo-adapter.test.ts`

**Interfaces:**
- `shopApi` selects `demoAdapter` when the path is `/shop` under a demo session flag (`/demo/toys` entry sets it); the adapter implements the same method set from the in-browser demo catalogue and keeps orders in demo state only.
- Persistent banner on every shop page in demo: "DEMO SHOP: orders are not real". No network calls to `/api/v1/shop/orders`.

- [ ] **Step 1: Failing tests:** adapter returns catalogue; `placeOrder` makes no `fetch` call (spy) and returns a code prefixed `DEMO-`; banner renders in demo. **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS. **Step 5: Commit** `add demo shop`.

### Task 14: End-to-end, accessibility, performance and docs

**Files:**
- Create: `apps/web/e2e/shop.spec.ts`
- Modify: `docs/api-contract.md`, `README.md` (short Shop section), `docs/deployment.md` (enable shop, UPI id, optional `TURNSTILE_SECRET`)

**Interfaces:** none produced; this task proves the flow end to end.

- [ ] **Step 1: Write Playwright spec** `shop.spec.ts` against the worker config: merchant enables shop → shopper (fresh context, mobile viewport) browses, adds two items, checks out with UPI → status page shows "Awaiting payment confirmation" and no "paid" → merchant sees the order in the queue, confirms payment → shopper page updates to confirmed; repeat key paths in dark mode; keyboard-only checkout; axe scan of home, product, cart, checkout (no serious/critical violations).
- [ ] **Step 2:** Run it, fix real defects found (do not weaken assertions).
- [ ] **Step 3:** Record in the PR description: shop chunk gzip size, Lighthouse mobile performance for `/shop` and a product page (target ≥ 90; report actual numbers).
- [ ] **Step 4:** Update `docs/api-contract.md` with every new endpoint, error code (`SHOP_DISABLED`, `ITEM_UNAVAILABLE`, `STOCK_CONFLICT`, `ALREADY_PAID`) and the v1 sellable-variant rule.
- [ ] **Step 5:** Run the full gate: `pnpm install && pnpm typecheck && pnpm test && pnpm build` and the worker e2e suite; all must pass.
- [ ] **Step 6: Commit** `add shop e2e, docs and performance notes`; push; update draft PR with test results, migrations 0052 and 0053 and remaining risks (no payment gateway, manual confirmation, unpaid orders hold stock until cancelled).

---

## Self-review notes
- Spec coverage: public pages (9–11), opt-out default (Global Constraints, Task 1), pay-after-order (5, 11), merchant queue/confirm/cancel (6, 7, 12), emails (8), settings (4, 12), demo (13), perf/a11y/docs (14), rate limiting and honeypot (5), no payment-success wording (11, 14).
- New decision beyond the spec: v1 sells simple variants only (see Global Constraints); everything else is spec-conformant.
- Names checked: `resolveShop`, `priceShopLines`, `sendNoticeEmailInBackground`, `shop:manage`, `shop_reserve`/`shop_release` are used identically across tasks.
