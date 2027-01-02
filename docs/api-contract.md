# Storefront API v1 — frontend integration contract

**Implementation reference:** PR-A #4, `apps/api/src/*.ts`. Detailed endpoint inventory: `docs/api-backend-status.md`. Claude PR-B should consume these endpoints; if a contract change is required, discuss it in PR #5 before changing server-owned files.

## HTTP and authentication
- API under /api/v1, JSON unless uploading binary media. Same-origin cookie session.
- Registration: POST /auth/register {email,passwordKey,organizationName,storeName,currency?}. `passwordKey` is the browser-derived 43-char base64url key (PBKDF2-SHA256, 600k iterations, salt=SHA-256('storefront-password-kdf-v1:'+lowercased email)); raw `password` is accepted only with APP_ENV=development. See docs/cpu-budget.md. With APP_ENV=development returns 201 {data:{id,email,organizationId,storeId,registerId,role,csrfToken}} + HttpOnly cookie. Outside development it also returns 201 with the session cookie and `emailVerified:false`; the verification email is sent in the background (a mail failure never fails signup; use POST /auth/verification/resend). Unverified accounts can sign in and operate, but POST /team/invitations and POST /orders/:id/receipt-shares/email return 403 EMAIL_UNVERIFIED until the address is verified.
- Login POST /auth/login {email,passwordKey} returns session cookie and csrfToken. GET /auth/me returns id,email,emailVerified,role,organizationId,organizations,csrfToken. Logout POST /auth/logout.
- Authenticated state mutation: include X-CSRF-Token with value from /auth/me or login response. For signup/login/reset, the Worker enforces Origin policy. No JWT or cookie token in localStorage.
- Successful responses {data:{...}} or collection {data:[...],page:{cursor:string|null}} where implemented; errors {error:{code,message,details:[]}} with real HTTP 401/403/404/409/422/429/503.
- UUID IDs, ISO-4217 currency, **integer minor units** for money, **Unix second** timestamps from D1 (convert in frontend), integer quantities. Weighted items are supported by scaling: the variant carries `quantityScale`/`quantityStep`/`priceBasisQuantity` (set via `PUT /catalog/variants/:id/measurement`), and checkout `quantity` is always an integer in those scaled units.
- Roles owner,manager,cashier,inventory. Permissions enforced by Worker, not just navigation.

## Operations

Identity: /auth/verification/resend, /auth/verify-email, /auth/forgot-password, /auth/reset-password {email,token,newPasswordKey}, /auth/invitations/accept {email,token,passwordKey}; /auth/select-organization; /organization; /stores; /registers; /team; /team/invitations; /team/:id.

Catalog: GET/POST /categories, GET/POST /products, GET/PATCH /products/:id; GET/POST /variants, PATCH /variants/:id. Product input includes name,sku?,priceMinor,currency,taxable? (default true),taxRateBps? (default 0), categoryId?, barcode?. Initial product creation always creates default variant.

Import: POST /catalog/imports {dryRun?:boolean,storeId?:uuid,rows:[{name,sku,priceMinor,barcode?,taxRateBps?,initialStock?}]}; maximum 50 rows per atomic batch, dryRun true by default. If initialStock is nonzero, storeId required. Committed import will reject duplicate SKUs.

Inventory: GET /inventory?storeId=&cursor=; GET /inventory/movements; POST /inventory/adjustments {storeId,variantId,delta,reason}; GET/POST /inventory/transfers; POST /inventory/transfers/:id/receive.

Inventory intelligence (all tenant-scoped, permission-gated): counts GET/POST /inventory/counts, GET /inventory/counts/:id, PATCH /inventory/counts/:id/lines/:variantId, POST /inventory/counts/:id/{submit,approve,reject} (full or cycle counts; approval posts discrepancies to the stock ledger); serials GET/POST /inventory/serials, GET /inventory/serials/lookup?code=, PATCH /inventory/serials/:id; batches/expiry GET/POST /inventory/batches, PATCH /inventory/batches/:id, PUT /catalog/variants/:id/batch-tracking; bundles GET /catalog/bundles, PUT/DELETE /catalog/variants/:id/bundle; weighted items GET /inventory/scale-lookup?code=, PUT /catalog/variants/:id/measurement; reorder GET /inventory/reorder-suggestions, PUT /inventory/reorder-policies/:variantId, POST /inventory/alerts/:variantId/snooze, PATCH /inventory/threshold; valuation POST /inventory/revalue, GET /reports/valuation.

Customers: GET/POST /customers; GET/PATCH /customers/:id.

Register: POST /register-sessions/open {registerId,openingCashMinor}; GET /register-sessions/active?registerId=; GET /register-sessions/:id/summary (payments, immutable closed expected/variance, cashSalesMinor, cashInMinor, cashOutMinor, cashRefundMinor, cashMovementCount); GET /register-sessions/:id/cash-movements?limit=&cursor= (manager-only tenant scoped itemized drawer movements, data + page.cursor; cursor=createdAt:uuid); POST /register-sessions/:id/cash-movements {idempotencyKey,amountMinor,reason} with matching Idempotency-Key header (201 new, 200 same-key replay, 409 changed key/session/closed drawer or insufficient recorded cash); POST /register-sessions/:id/close {closingCashMinor,notes?,idempotencyKey?} with matching header when keyed (same-key closed replay returns 200, mismatch 409; old clients may omit close key).

Checkout: POST /checkout {registerSessionId,idempotencyKey,customerId?,overrideToken?,lines:[{variantId,quantity,discountMinor?,serialItemIds?}],(tender|tenders),expectedPayableMinor?,quoteToken?}, with same Idempotency-Key header. Send **exactly one** of `tender` (single payment) or `tenders` (split payment, 1-5 lines); both or neither is a 422. A tender line is `{method:'cash'|'external_card'|'manual_upi',amountMinor,attestedByCashier?,reference?}`. The server checks stock and session, calculates final line prices, tax and cash rounding, and returns 201 {data:{id,status,subtotalMinor,discountMinor,taxMinor,roundingMinor,totalMinor,changeMinor,storeId,paymentMethod,createdAt}}. `expectedPayableMinor` is only a client assertion: a mismatch with the server total is rejected and is never used as a price. Optionally call POST /checkout/quote {registerSessionId,idempotencyKey,customerId?,lines} first; it returns a signed, short-lived `quoteToken` plus server totals that the register shows as the 'server quote' and passes back to checkout. Replayed identical request returns 200 same receipt; different payload with same key returns 409 DUPLICATE_IDEMPOTENCY_CONFLICT; a payment a manager already reconciled offline returns 409 OFFLINE_PAYMENT_ALREADY_REVIEWED. The tender methods are cashier-confirmed only; no automatic card charge is performed.

Orders: GET /orders?storeId=&cursor=; optional customerId on checkout must belong to the session's organization; GET /orders/:id; GET /orders/:id/receipt; POST /orders/:id/returns {reason,method,items:[{orderItemId,quantity,restock}]}. A refund entry represents an audited manual tender action, not money returned through a gateway.

Receipt sharing: POST /orders/:id/receipt-shares {id,kind:'standard'|'gift'} returns a private, expiring token (link `/shared-receipt#<token>`); POST /orders/:id/receipt-shares/email {shareId,email}; POST /orders/:id/receipt-shares/revoke revokes all links; public POST /receipt-shares/redeem {token} returns a redacted snapshot (no customer identity, cost or payment reference). WhatsApp/SMS hand-off is client-only: the register opens the cashier's own messaging app with the link prefilled, and delivery is never confirmed.

Reports: GET /reports/summary?storeId=&from=&to= and /reports/products?from=&to=. from/to currently Unix seconds, not ISO. Per-cashier report: GET /reports/cashiers.

Purchasing: GET/POST /suppliers; PATCH /suppliers/:id; GET/POST /purchase-orders; GET /purchase-orders/:id; POST /purchase-orders/:id/receive with Idempotency-Key and {idempotencyKey,items:[{itemId,quantity}]}.

Media: POST /media binary file with image/png/jpeg/webp and max 2MB; GET /media/:id. Requires Worker R2 binding named MEDIA.

Billing: GET /billing/plan read-only entitlements/usage. No payment processor.

Operator controls: POST /auth/pin-switch, POST /team/me/pin, GET /team/operators, POST /auth/manager-override (returns an `overrideToken` for checkout/returns); GET /audit-log; customer display pairing POST /display-pairs, /display-pairs/:id/publish, /display-pairs/:id/revoke, /display-pairs/view; offline recovery POST /offline-recovery/reviews; GET /pos/bootstrap; bulk catalog POST /catalog/bulk-updates(/preview) and /catalog/import-jobs.

WooCommerce: POST /integrations/woocommerce/connect {url,consumerKey,consumerSecret,fulfillmentStoreId?}; GET /integrations/woocommerce/status; POST /integrations/woocommerce/sync {page}; POST /integrations/woocommerce/sync-orders {page}; POST /integrations/woocommerce/push-stock {limit}; GET /integrations/woocommerce/events and /orders; signed POST /webhooks/woocommerce/:connectionId. Initial imports only simple products; incoming webhook queued to inbox, not automatically applied.

Receipt templates (migration 0049, see docs/handoffs/pr-b-receipt-template-contract.md): `organizations.receipt_template` JSON on PATCH /organization and GET /organization / /auth/me (`receiptTemplate`, plus server-derived `logoUrl`); `stores.phone|email|website` on POST/PATCH /stores; GET /orders/:id/receipt adds `organization.receiptTemplate`, `organization.logoUrl`, `store.phone|email|website` and per-line `imageUrl`, `shortDescription`.

## Reporting, saved views and emailed reports (migration 0051)

Design: `docs/superpowers/specs/2026-12-26-reporting-and-management-design.md`. All endpoints are tenant-scoped; `from`/`to` are Unix seconds (the web client converts from local `YYYY-MM-DD` days, `to` exclusive).

- `GET /reports/summary?storeId=&from=&to=` also returns `discountMinor`, `refundCount` and `byDay[].orderCount`. Requires `reports:read`.
- `GET /reports/categories` (net revenue excluding tax, COGS, margin, share of revenue), `GET /reports/customers` (top customers, new vs returning, walk-in totals), `GET /reports/taxes` (collected, refunded and net tax by effective rate; the rate is derived as tax over taxable amount because lines do not store one), `GET /reports/registers` (shift cash-up: expected, counted, variance), `GET /reports/stock-health?storeId=&days=` (out, low, not selling, healthy, with value at cost). All `reports:read`.
- `GET /orders` accepts `cashierId`, `method` (any payment of that tender), `minMinor` and `maxMinor` in addition to `status`, `customerId`, `search`, `from`, `to`, `cursor`, `limit`. An inverted amount range is a 422.
- Saved views (per user, not shared): `GET /saved-views?scope=`, `POST /saved-views` (upsert by name, max 30 per scope, filters up to 4000 characters), `DELETE /saved-views/:id`. Scopes: `orders`, `products`, `inventory`, `customers`, `reports`.
- Emailed reports (`members:manage`; creating also needs a verified email): `GET/POST /report-schedules`, `PATCH /report-schedules/:id` (`{enabled}`), `DELETE /report-schedules/:id`. Max 10 per organization. The 15-minute cron sends plain-text digests in the store's time zone; each period is claimed with a compare-and-set so overlapping runs never double-send, and a failing mailbox is retried up to four times per period and then skipped.

## Scanning and linking (migration 0050)

- `GET /catalog/scan-lookup?storeId=<uuid>&code=<urlencoded>` requires an active permitted store and a printable 1–80 character code. The response is a `ScanResult` from `@storefront/contracts`. Priority is in-stock serial at this store, active exact SKU/primary/alias, then valid scale EAN with positive step-aligned quantity. Read `variant.selectedSerialItem` for serials and `variant.selectedQuantity` for weights. Misses return `{kind:'none',variant:null}`.
- `POST /variants/:id/barcode/generate` preserves an existing primary. New codes use SF, eight Crockford base32 characters and one Luhn mod-32 character. Print as Code 128. Existing EAN labels keep their identities.
- Catalog writers can use `PATCH /variants/:id` for a primary, `POST /variants/:id/barcode-aliases` for an alternate and `POST /variants/:id/barcode/make-main` with `{barcode}` for an atomic swap. Optional `source` is manual, scan_camera or scan_wedge. A successful promotion is safe to repeat. Conflicts between an exact code and an active weighted PLU return 422 RESERVED_CODE.
- Cashiers can request `POST /auth/manager-override` with `{action:'barcode_link',variantId,barcode,managerUserId,pin}` (no registerSessionId). Submit the resulting token to `POST /variants/:id/barcode/link` with exactly `{barcode,overrideToken,source?}`. The 180-second grant is bound to the organization, cashier, signed-in session, active manager, variant and exact code. A link fills a missing primary or adds an alternate, returning `{barcode,placement:'main'|'alternate'}`. On 409 LINK_NOT_APPROVED, rescan before requesting fresh approval. No general catalog permissions are granted.
- Web client alignment and the next adoption steps: `docs/handoffs/pr-b-barcode-request.md`.
- Bulk store-code generation (`POST /variants/barcode/generate-bulk`, requested, not yet built): see the "Bulk store-code generation" section of `docs/handoffs/pr-b-barcode-request.md`.

## Online shop (migrations 0052 to 0054)

Design: `docs/superpowers/specs/2026-12-26-online-shop-design.md`. Request and response schemas are in `packages/contracts/src/shop.ts`; read them there rather than from this summary. One deployment serves one shop: the public endpoints never take an organization or store from the request, they use the `shop_settings` row with `enabled=1` of the one organization the shop is bound to: `SHOP_ORGANIZATION_ID` when set, otherwise the oldest organization (`created_at`, then `id`). Another organization's enabled row is never served, and with `APP_ENV=development` the binding is not enforced (the shared-database worker specs register a fresh organization each). While no shop is enabled **every** public shop endpoint, including the order status page, answers `404 SHOP_DISABLED`.

**Public endpoints** (no session; `GET /api/v1/shop/*`, `POST /api/v1/shop/orders`):
- `GET /shop/config` returns `ShopConfig` (name, currency, delivery fee, free-delivery threshold, `pickupEnabled`, `codEnabled`, `upiEnabled`, `heroTitle`, `heroTagline`, `contactText`, `policyText`). A blank `heroTitle` means the shop shows its name instead. Cacheable (`public, max-age=60, stale-while-revalidate=300`), as are `/shop/categories`, `/shop/products`, `/shop/products/:id`, `/shop/facets` and `/shop/best-sellers`; `/shop/media/:id` is `public, max-age=31536000, immutable`.
- `GET /shop/categories` returns categories that hold at least one visible product.
- `GET /shop/products?q=&category=&minPrice=&maxPrice=&inStock=1&featured=1&sort=&limit=&cursor=` returns `ShopProduct[]` with `page.cursor` (an offset; null at the end; `limit` 1-100, default 30). `q` is a substring of the name (at most 80 characters; `%`, `_` and `\` match literally). `sort` is `price_asc`, `price_desc` or `new`; absent or any other value gives the merchant's order (`shopSort`, then name). Only active products with `shop_visible=1` appear. Each variant carries price, tax mode and rate (so a cart can estimate; the server total stays authoritative), a coarse `stock` (`in_stock`, `low`, `out`; never a count) and `sellable`.
  - Filters: `minPrice` and `maxPrice` are minor units, inclusive, and compare with `fromPriceMinor` (the cheapest variant). `inStock=1` keeps products with at least one variant that can be bought online now. `featured=1` keeps products the merchant featured; every product carries `featured`. Unreadable values are ignored and a reversed range is swapped, so an edited link never fails.
- `GET /shop/facets` takes the same `q` and filters and returns `ShopFacets`: `total` for all of them, and for each filter what choosing it would give with the other filters unchanged (`categories:[{id,count}]`, `inStock`, `featured`, and the price range `priceMinMinor`/`priceMaxMinor`). A category missing from the list has none. Both prices are 0 when nothing matches.
- `GET /shop/best-sellers` returns up to 8 `ShopProduct`, best first: units sold in completed sales over the last 90 days, in store and online, less returns. Weighed items are left out. The ranking may be 10 minutes old, but the server reads visibility, price and stock fresh for every answer it gives (a browser may then reuse that answer as described for `/shop/config`). The numbers sold are never returned.
- `GET /shop/products/:id` returns one `ShopProduct`; a hidden, archived or unknown product is `404 NOT_FOUND`.
- `GET /shop/media/:id` streams the image of a visible product (`immutable`, one year); anything else is `404 NOT_FOUND`.
- `POST /shop/orders` places an order and reserves stock (`shop_reserve` movements). Body: `ShopOrderRequest` with a client-generated UUID `idempotencyKey`, `items:[{variantId,quantity}]` (1-30 lines, quantity 1-20, no repeated variant), `fulfilment` (`delivery` needs `address`), `paymentPreference` (`upi`, `cod`, `pickup`; `pickup` needs `fulfilment:'pickup'`), `customer:{name,phone,email?}`, optional `turnstileToken`, and the honeypot `website`. The client never sends a price; the server prices, taxes and adds the delivery fee. Answers `201 {data:{code,statusToken,totalMinor,deliveryFeeMinor,paymentPreference,upiUri}}` with `Cache-Control: no-store`. Replaying the **same** key and body returns `200` with the same code and token (stock reserved once); the same key with a different body is `409 DUPLICATE_IDEMPOTENCY_CONFLICT`. A replay is answered before the rate limit and the bot check. For a new request the rate limit runs after schema validation but before the bot check and the stock, price and option checks, so refused attempts count towards the 5 per 15 minutes. `upiUri` is `upi://pay?...` for UPI orders in INR and null otherwise.
- `GET /shop/orders/:code` with header `X-Order-Token: <statusToken>` returns `ShopOrderStatus` (status, `paymentState` `awaiting|confirmed`, fulfilment, item names, totals), `no-store`. A wrong token and an unknown code are the same `404 NOT_FOUND`. The token is an HMAC of the order id keyed with `SESSION_PEPPER`, and only its hash is stored at placement, so rotating the pepper leaves already-issued tokens working; tokens derived afterwards (links emailed later for older orders, the token in a replayed placement response for an older order) differ and give 404. A shop order is not "paid" until `paymentState` is `confirmed`; the shop UI never says paid or payment received before that.

**Merchant endpoints** (session + `X-CSRF-Token`; all require permission `shop:manage`, held by owner and manager; a cashier gets `403`):
- `GET /shop-settings` (defaults when never saved), `PUT /shop-settings` with `ShopSettingsInput` (`heroTitle` up to 80 characters and `heroTagline` up to 160; leaving either out clears it). Enabling needs pickup, cash on delivery or a UPI id, else `422 VALIDATION_ERROR`; a store of another organization is `422 VALIDATION_ERROR`; any `PUT` from an organization the shop is not bound to is `403 SHOP_NOT_AVAILABLE` (it can still `GET` its own defaults); enabling while another organization's shop is enabled is `409 SHOP_ALREADY_ENABLED`.
- `GET /shop-orders?status=&limit=&cursor=` (newest first; cursor `<created_at>:<id>`; an unknown status or malformed cursor is `422 VALIDATION_ERROR`) and `GET /shop-orders/:id` (adds items with SKU and unit price, and the address).
- `POST /shop-orders/:id/status {status}` moves forward one step: `new` to `confirmed` to `packed`, then `shipped` to `completed` (delivery) or `ready` to `completed` (pickup). Any other change is `409 INVALID_STATUS_TRANSITION`.
- `POST /shop-orders/:id/cancel {reason}` cancels an unpaid order and releases its stock exactly once (`shop_release`; a variant the merchant has since stopped tracking has nothing to release and is skipped, the cancel still succeeds). Cancelling a `completed` order whose payment was never confirmed is allowed and puts its items back in stock. Repeating it returns the cancelled order (200). A paid order is `409 ALREADY_PAID`.
- `POST /shop-orders/:id/confirm-payment {idempotencyKey,method:'manual_upi'|'cash',reference?}` with a matching `Idempotency-Key` header (else `422 IDEMPOTENCY_REQUIRED`). The first call turns the order into a normal sale (`orders`, `order_items`, `order_payments`; tax and cost come from the snapshot taken at placement) and answers `201`; a repeat with the same key and body answers `200` with the same order. A different key on a paid order is `409 ALREADY_PAID` with `details:[<sale id>]`; a cancelled order is `409 ORDER_CANCELLED`; the same key with another body is `409 DUPLICATE_IDEMPOTENCY_CONFLICT`; a lost race is `409 CONFLICT` (nothing recorded, retry). Online cash is not part of any register shift.
- Product visibility: `POST /products` and `PATCH /products/:id` accept `shopVisible` (default true), `shopDescription` (the only description the shop publishes; empty means none, and the internal `description` is never served by any public shop endpoint), `shopSort` (integer or null) and `shopFeatured` (default false).

**Errors specific to the shop** (body `{error:{code,message,details}}`):

| Status | Code | When |
|---|---|---|
| 404 | `SHOP_DISABLED` | No shop is enabled (every public shop endpoint, order status included). |
| 422 | `ITEM_UNAVAILABLE` | A line is hidden, archived, unknown or not sellable; `details` lists the variant ids. |
| 409 | `STOCK_CONFLICT` | Not enough stock for a tracked line; `details` lists the variant ids. Two shoppers racing for the last unit: exactly one wins. |
| 422 | `PAYMENT_UNAVAILABLE` | The chosen option is off (cash on delivery, or UPI with no UPI id or a non-INR shop). |
| 422 | `FULFILMENT_UNAVAILABLE` | Store pickup is off. |
| 422 | `VALIDATION_ERROR` / `INVALID_CHECKOUT` | Malformed body, repeated variant, pay-at-pickup with delivery, or a total the domain rejects. |
| 409 | `DUPLICATE_IDEMPOTENCY_CONFLICT` | The key was used for a different request (order or confirm-payment). |
| 429 | `RATE_LIMITED` | More than 5 orders in 15 minutes from one client address (the key is the IPv4 address, or the /64 prefix of an IPv6 address). |
| 403 | `BOT_CHECK_FAILED` | `TURNSTILE_SECRET` is set and the token is missing or rejected. |
| 503 | `BOT_CHECK_UNAVAILABLE` | `TURNSTILE_SECRET` is set and Cloudflare could not be reached; nothing is ordered, retry. |
| 503 | `SHOP_BUSY` | Six consecutive write races; nothing was ordered, retry with the same key. |
| 403 | `SHOP_NOT_AVAILABLE` | `PUT /shop-settings` from an organization the shop is not bound to (see above). |
| 409 | `SHOP_ALREADY_ENABLED` | `PUT /shop-settings` while another shop is enabled on this deployment. |
| 409 | `ALREADY_PAID` | Cancel on a paid order; or a second confirm-payment (then `details:[<sale id>]`). |
| 409 | `INVALID_STATUS_TRANSITION` | `/status` asks for anything but the next step. |

A filled honeypot (`website`) is answered like a success (`201`, a code and token) but no order exists and nothing is reserved.

**v1 sellable-variant rule.** Only simple variants can be bought online: `tracking_mode='none'`, no batch tracking, not a bundle, and unit measurement with scale 1 (no weighed items). Other variants are listed with `sellable:false` (the shop shows "Available in store") and an order containing one is `422 ITEM_UNAVAILABLE`. Unpaid orders keep their stock reserved until a merchant cancels them; there is no automatic expiry.

## Important limitations and UX behavior
- Login/registration production email requires sender/provider setup; show mail configuration errors.
- 409 STOCK_CONFLICT, SESSION_CLOSED, DUPLICATE_IDEMPOTENCY_CONFLICT are actionable client error states; keep the original idempotency key on retry after network failure.
- Offline cash sales remain **provisional** until an acknowledged replay; offline payment gateways are not supported.
- Public preview storefront data is illustrative and must be isolated from authenticated merchant records.
- No production merchant launch until the backend, frontend, payment and Cloudflare quota/failover behaviors pass end-to-end.

## Store credit and loyalty (0055)

Amounts use integer minor units and points use whole numbers. Balances belong to the organization and customer across all stores. The Worker resolves identity, currency, prices, discounts and tax. Loyalty starts disabled. Existing store credit remains usable while loyalty is paused.

| API under `/api/v1` | Access and behavior |
| --- | --- |
| GET `/customers/:id/wallet?before=<revision>` | Owner, manager and cashier. Returns creditMinor, points, currency, rules and revision. Managers and owners get up to 20 entries newest first. Pass next as before until null. Cashiers get no activity. |
| POST `/customers/:id/wallet/adjustments` | Owner or manager with their own register PIN. Send storeId, revision, unit (credit or points), signed nonzero delta, reason, pin and idempotencyKey with matching Idempotency-Key. 201 on create, 200 on replay, 409 for stale revision, changed request or insufficient balance. PIN is excluded from storage and replay hashes. |
| GET or PUT `/loyalty` | Manager or owner. PUT replaces enabled, pointsPerMajorUnit, redeemValueMinorPerPoint and minRedeemPoints. Rate, value and minimum are positive integers up to 1,000,000. |
| GET `/reports/credit-liability` | reports:read. Current organization-wide outstandingMinor, customers holding credit, points, lifetime issuedMinor including credit refunds, spentMinor, shortfalls and up to ten recent exceptions linking order and refund. Manual deductions equal issued minus spent minus outstanding. |

At checkout select a customer before spending. Send optional loyaltyRedeemPoints and the full ordered tenders array (method and amountMinor) to POST `/checkout/quote` when redeeming. At most one positive store_credit amount is allowed among five total tenders. The signed quote binds amounts, methods, points request, rules and balance revision. Submit the same mix, quoteToken and expectedPayableMinor to POST `/checkout`. Expected payable is the full order total after discounts, tax and cash rounding, including the credit portion. Credit is a payment. Only cash contributes to change or drawer totals. Provisional sales allow one cash tender and cannot redeem. An accepted cash replay earns once.

Points reduce the pre-tax price. Whole-point redemption is capped at the remaining gross price. Earning excludes discounts, tax and credit. Authenticated sale and receipt details include the original storeCreditAppliedMinor, storeCreditBalanceMinor, loyaltyEarnedPoints, loyaltyRedeemedPoints and loyaltyBalance when a movement was posted. Public receipt snapshots omit wallet data.

For returns keep `method=original` and echo the verified payouts and refund amount, or use `method=store_credit` with expectedRefundMinor for the original customer. A credit-funded order cannot be cashed out. On exchanges set refundToCredit to true and send one matching store_credit expected payout to credit the original customer. Replacement and return commit together. The replacement uses the pre-exchange balance. Partial returns restore redeemed points and reverse earned points using original per-line allocations. Unavailable earned points produce an audited shortfall, never debt.
