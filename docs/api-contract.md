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

## Scanning and linking (migration 0050)

- `GET /catalog/scan-lookup?storeId=<uuid>&code=<urlencoded>` requires an active permitted store and a printable 1–80 character code. The response is a `ScanResult` from `@storefront/contracts`. Priority is in-stock serial at this store, active exact SKU/primary/alias, then valid scale EAN with positive step-aligned quantity. Read `variant.selectedSerialItem` for serials and `variant.selectedQuantity` for weights. Misses return `{kind:'none',variant:null}`.
- `POST /variants/:id/barcode/generate` preserves an existing primary. New codes use SF, eight Crockford base32 characters and one Luhn mod-32 character. Print as Code 128. Existing EAN labels keep their identities.
- Catalog writers can use `PATCH /variants/:id` for a primary, `POST /variants/:id/barcode-aliases` for an alternate and `POST /variants/:id/barcode/make-main` with `{barcode}` for an atomic swap. Optional `source` is manual, scan_camera or scan_wedge. A successful promotion is safe to repeat. Conflicts between an exact code and an active weighted PLU return 422 RESERVED_CODE.
- Cashiers can request `POST /auth/manager-override` with `{action:'barcode_link',variantId,barcode,managerUserId,pin}` (no registerSessionId). Submit the resulting token to `POST /variants/:id/barcode/link` with exactly `{barcode,overrideToken,source?}`. The 180-second grant is bound to the organization, cashier, signed-in session, active manager, variant and exact code. A link fills a missing primary or adds an alternate, returning `{barcode,placement:'main'|'alternate'}`. On 409 LINK_NOT_APPROVED, rescan before requesting fresh approval. No general catalog permissions are granted.
- Web client alignment and the next adoption steps: `docs/handoffs/pr-b-barcode-request.md`.
- Bulk store-code generation (`POST /variants/barcode/generate-bulk`, requested, not yet built): see the "Bulk store-code generation" section of `docs/handoffs/pr-b-barcode-request.md`.

## Important limitations and UX behavior
- Login/registration production email requires sender/provider setup; show mail configuration errors.
- 409 STOCK_CONFLICT, SESSION_CLOSED, DUPLICATE_IDEMPOTENCY_CONFLICT are actionable client error states; keep the original idempotency key on retry after network failure.
- Offline cash sales remain **provisional** until an acknowledged replay; offline payment gateways are not supported.
- Public preview storefront data is illustrative and must be isolated from authenticated merchant records.
- No production merchant launch until the backend, frontend, payment and Cloudflare quota/failover behaviors pass end-to-end.

## Store credit and loyalty (0051)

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
