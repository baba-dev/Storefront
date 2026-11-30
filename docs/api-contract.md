# Storefront API v1 — frontend integration contract

**Implementation reference:** PR-A #4, `apps/api/src/*.ts`. Detailed endpoint inventory: `docs/api-backend-status.md`. Claude PR-B should consume these endpoints; if a contract change is required, discuss it in PR #5 before changing server-owned files.

## HTTP and authentication
- API under /api/v1, JSON unless uploading binary media. Same-origin cookie session.
- Registration: POST /auth/register {email,passwordKey,organizationName,storeName,currency?}. `passwordKey` is the browser-derived 43-char base64url key (PBKDF2-SHA256, 600k iterations, salt=SHA-256('storefront-password-kdf-v1:'+lowercased email)); raw `password` is accepted only with APP_ENV=development. See docs/cpu-budget.md. With APP_ENV=development returns 201 {data:{id,email,organizationId,storeId,registerId,role,csrfToken}} + HttpOnly cookie. Production returns 202 {data:{verificationRequired,email}} until verification.
- Login POST /auth/login {email,passwordKey} returns session cookie and csrfToken. GET /auth/me returns id,email,emailVerified,role,organizationId,organizations,csrfToken. Logout POST /auth/logout.
- Authenticated state mutation: include X-CSRF-Token with value from /auth/me or login response. For signup/login/reset, the Worker enforces Origin policy. No JWT or cookie token in localStorage.
- Successful responses {data:{...}} or collection {data:[...],page:{cursor:string|null}} where implemented; errors {error:{code,message,details:[]}} with real HTTP 401/403/404/409/422/429/503.
- UUID IDs, ISO-4217 currency, **integer minor units** for money, **Unix second** timestamps from D1 (convert in frontend), integer quantities (weighted quantity support postponed).
- Roles owner,manager,cashier,inventory. Permissions enforced by Worker, not just navigation.

## Operations

Identity: /auth/verification/resend, /auth/verify-email, /auth/forgot-password, /auth/reset-password {email,token,newPasswordKey}, /auth/invitations/accept {email,token,passwordKey}; /auth/select-organization; /organization; /stores; /registers; /team; /team/invitations; /team/:id.

Catalog: GET/POST /categories, GET/POST /products, GET/PATCH /products/:id; GET/POST /variants, PATCH /variants/:id. Product input includes name,sku?,priceMinor,currency,taxable? (default true),taxRateBps? (default 0), categoryId?, barcode?. Initial product creation always creates default variant.

Import: POST /catalog/imports {dryRun?:boolean,storeId?:uuid,rows:[{name,sku,priceMinor,barcode?,taxRateBps?,initialStock?}]}; maximum 50 rows per atomic batch, dryRun true by default. If initialStock is nonzero, storeId required. Committed import will reject duplicate SKUs.

Inventory: GET /inventory?storeId=&cursor=; GET /inventory/movements; POST /inventory/adjustments {storeId,variantId,delta,reason}; GET/POST /inventory/transfers; POST /inventory/transfers/:id/receive.

Customers: GET/POST /customers; GET/PATCH /customers/:id.

Register: POST /register-sessions/open {registerId,openingCashMinor}; GET /register-sessions/active?registerId=; GET /register-sessions/:id/summary (payments, immutable closed expected/variance, cashSalesMinor, cashInMinor, cashOutMinor, cashRefundMinor, cashMovementCount); GET /register-sessions/:id/cash-movements?limit=&cursor= (manager-only tenant scoped itemized drawer movements, data + page.cursor; cursor=createdAt:uuid); POST /register-sessions/:id/cash-movements {idempotencyKey,amountMinor,reason} with matching Idempotency-Key header (201 new, 200 same-key replay, 409 changed key/session/closed drawer or insufficient recorded cash); POST /register-sessions/:id/close {closingCashMinor,notes?,idempotencyKey?} with matching header when keyed (same-key closed replay returns 200, mismatch 409; old clients may omit close key).

Checkout: POST /checkout {registerSessionId,idempotencyKey,customerId?:uuid,lines:[{variantId,quantity,discountMinor?}],tender:{method:'cash'|'external_card'|'manual_upi',amountMinor}}, with same Idempotency-Key header. Server checks stock and session and calculates final line prices/tax; success 201 {data:{id,status,subtotalMinor,discountMinor,taxMinor,totalMinor,changeMinor,storeId,paymentMethod,createdAt}}. Replayed identical request returns 200 same receipt; different payload with same key returns 409. The tender methods are cashier-confirmed only; no automatic card charge is performed.

Orders: GET /orders?storeId=&cursor=; optional customerId on checkout must belong to the session's organization; GET /orders/:id; GET /orders/:id/receipt; POST /orders/:id/returns {reason,method,items:[{orderItemId,quantity,restock}]}. A refund entry represents an audited manual tender action, not money returned through a gateway.

Reports: GET /reports/summary?storeId=&from=&to= and /reports/products?from=&to=. from/to currently Unix seconds, not ISO.

Purchasing: GET/POST /suppliers; PATCH /suppliers/:id; GET/POST /purchase-orders; GET /purchase-orders/:id; POST /purchase-orders/:id/receive with Idempotency-Key and {idempotencyKey,items:[{itemId,quantity}]}.

Media: POST /media binary file with image/png/jpeg/webp and max 2MB; GET /media/:id. Requires Worker R2 binding named MEDIA.

Billing: GET /billing/plan read-only entitlements/usage. No payment processor.

WooCommerce: POST /integrations/woocommerce/connect {url,consumerKey,consumerSecret,fulfillmentStoreId?}; GET /integrations/woocommerce/status; POST /integrations/woocommerce/sync {page}; POST /integrations/woocommerce/sync-orders {page}; POST /integrations/woocommerce/push-stock {limit}; GET /integrations/woocommerce/events and /orders; signed POST /webhooks/woocommerce/:connectionId. Initial imports only simple products; incoming webhook queued to inbox, not automatically applied.

## Important limitations and UX behavior
- Login/registration production email requires sender/provider setup; show mail configuration errors.
- 409 STOCK_CONFLICT, SESSION_CLOSED, DUPLICATE_IDEMPOTENCY_CONFLICT are actionable client error states; keep the original idempotency key on retry after network failure.
- Offline cash sales remain **provisional** until an acknowledged replay; offline payment gateways are not supported.
- Public preview storefront data is illustrative and must be isolated from authenticated merchant records.
- No production merchant launch until the backend, frontend, payment and Cloudflare quota/failover behaviors pass end-to-end.
