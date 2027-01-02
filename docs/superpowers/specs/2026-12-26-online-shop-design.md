# Online shop: public storefront on the existing system (design)

Status: approved by the owner in conversation on 2026-12-26 (products default to visible in the shop).

## Intent and why
A merchant deployment gets a public, lightweight, good-looking online shop (reference: fundootoys.com: toy catalogue, cart, simple checkout). It reads the same catalogue and stock the register uses, so online and in-store sales never drift. Online orders land in the same admin, stock ledger, orders, reports and receipts the merchant already uses.

## Goals
- Public shop: home (category tiles, featured), product grid (search, category, price filters), product page (gallery, stock badge, price), slide-in cart, one-page guest checkout, order confirmation and order-status page.
- Payment = "place order, then pay": UPI, cash on delivery, or pay at pickup. The merchant confirms payment by hand (owner decision, matches `AGENTS.md` rule 4: never claim payment success without confirmation).
- Fulfilment choice: home delivery or store pickup.
- Merchant side: online-orders queue in the admin (new, confirmed, packed, shipped/ready, completed, cancelled), payment confirmation, cancel with stock release, order emails via the existing email module.
- Fast: shop is a separate lazy entry, never loads register code; WebP images from R2, lazy-loaded; target a small JS payload and good mobile Lighthouse scores.
- Warm Minimal look using `packages/ui` tokens, true dark mode, keyboard and screen-reader friendly.

## Non-goals
- No payment gateway, card capture or automatic payment confirmation.
- No customer accounts, wishlists, reviews, coupons, multi-currency, multi-store shop selection.
- No multi-tenancy: one merchant per deployment (project decision); the shop is bound to the deployment's organization and one fulfilment store via deployment config.
- No changes to WooCommerce sync behaviour.

## Anti-goals (failure even if it "works")
- Overselling, or a second stock path that bypasses the ledger.
- Trusting client prices, totals or stock; leaking cost, supplier or unpublished data.
- Any wording that says "paid" before the merchant confirms.
- Demo data mixing with real merchant data; a shop that is heavy or janky on a phone.

## Constraints
- Append-only migrations (next is 0052); integer minor units; immutable order line snapshots; idempotency keys; event-based stock; audited changes.
- Public endpoints must be rate-limited, org-scoped by deployment config (not by request input), read-only except order placement.
- Per the owner's earlier instruction, API, migration, shared contracts and web UI are delivered together in one branch and PR; `docs/api-contract.md` is updated in the same change.

## Approaches considered
1. **Separate shop tables, convert to a normal order on payment confirmation (chosen).** Placement writes `shop_orders` + `shop_order_items` (immutable snapshots) and reserves stock through the ledger. Confirming payment creates a regular `orders` row + `order_payments` (manual UPI / cash) with the confirming user as cashier, so reports, receipts and returns work unchanged.
2. Reuse `orders` directly with a `source='online'` column. Less code, but `orders.cashier_id` is NOT NULL and status/payment checks assume a register; fixing means a risky D1 table rebuild and touches every report.
3. Treat online orders as a WooCommerce-style external feed (`online_orders`). Wrong fit: it is for imported third-party orders and has no line items or customer details.

## Design

### Data (migrations 0052 and 0053, additive)
- `shop_settings` (single row per organization): enabled flag, fulfilment store id, flat delivery fee, free-delivery threshold, pickup enabled, UPI id and payee name, COD enabled, shop contact and policy text.
- `products`/`variants`: add `shop_visible` (default 1: products show in the shop unless the merchant turns them off; existing products backfill to 1) plus optional `shop_description`, `shop_sort`.
- `shop_orders`: id, public order code, org, store, status, fulfilment type, customer name/phone/email, address, payment preference, currency, subtotal/delivery/total minor, payment_state (`awaiting`, `confirmed`, `refunded_manual`), linked `order_id` once converted, idempotency key, timestamps.
- `shop_order_items`: immutable snapshots (variant id, name, sku, unit price, quantity, line total).
- Stock: placement writes `stock_movements` reason `shop_reserve` (delta negative, reference = shop order id, unique per variant per order); cancel writes `shop_release`. Balance never goes negative (checked in the same batch).

### API (`apps/api`, `packages/contracts`)
- Public, unauthenticated, cached, read-only: `GET /api/v1/shop/config`, `/shop/categories`, `/shop/products?q=&category=&cursor=`, `/shop/products/:id`. Returns only `shop_visible` items, price, images, and a coarse stock state (`in_stock`, `low`, `out`), never exact cost or counts beyond a low threshold.
- Public: `POST /api/v1/shop/orders` (Idempotency-Key, rate limited, honeypot plus optional Turnstile): server reprices every line, validates stock, computes delivery fee, writes order and reserve atomically in one D1 batch, returns order code and a private status token. `GET /api/v1/shop/orders/:code` with that token returns a redacted status.
- Authenticated, permission-gated (owner/manager): `GET /shop-orders`, `GET /shop-orders/:id`, `POST /shop-orders/:id/status`, `POST /shop-orders/:id/confirm-payment` (method, reference; converts to a normal order and payment), `POST /shop-orders/:id/cancel` (releases stock, audit-logged). `GET/PUT /shop/settings`.
- Emails (existing module): order received, payment confirmed, shipped/ready. Mail failure never fails the order.

### Web (`apps/web`, `packages/ui`)
- `main.tsx` already special-cases public paths (`/shared-receipt`, `/customer-display`) before loading the full app. The shop uses the same pattern: `/shop/*` mounts a dedicated lightweight root with its own router and no session provider.
- Cart in localStorage (variant id + qty only; prices are always refetched). Checkout shows the payment instructions after placement: UPI deep link/QR for the order total, or COD / pay-at-pickup text. Status page says "awaiting payment confirmation" until the merchant confirms.
- Admin: new "Online orders" page with a badge for new orders, an order detail with payment confirmation and cancel; Products page gets a "Show in shop" toggle, description and image; Settings gets a "Shop" section.
- Demo mode: the toys demo (`/demo/toys`) gets a clearly labelled demo shop that never calls the live API.

### Tests
- API: pricing server-side, oversell race, idempotent replay, cancel releases stock exactly once, payment confirmation creates one order and one payment, unpublished items never exposed, rate limit.
- Web: component tests for cart and checkout; Playwright for browse → cart → checkout → confirm in admin, mobile and dark mode; accessibility checks.

## Left to the builder
Exact visual details, filter UI, image sizes, the low-stock threshold, email copy, and verifying that existing `orders` and `order_payments` checks accept the converted rows (adding an additive migration if not).

## Calls I made (change any)
- Shop items are on by default and the merchant can turn any off (owner decision).
- Flat delivery fee with an optional free-over threshold, plus pickup; no per-pincode zones.
- Guest checkout needs name, phone and address only; email optional.
- Stock is reserved at placement, not at payment confirmation, and unpaid orders are not auto-expired in v1 (the merchant cancels manually).
- Online-order conversion uses the confirming merchant as the cashier on the normal order.
