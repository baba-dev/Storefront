# API v1 contract — implementation target

The bootstrap API intentionally returns 501 for /api/v1/*; PR-A implements these contracts. PR-B may build UI against fixtures but may not present mock data as live.

## Transport
- Base path: /api/v1 on same origin; JSON over HTTPS.
- Session: Secure HttpOnly SameSite=Lax cookie; CSRF defense on state-changing operations; no bearer tokens in localStorage.
- Tenant selection is bound to authenticated membership and store authorization on the server; NEVER trust arbitrary organization_id from the UI.
- Successful single resources: { "data": {...} }. Collections: { "data": [...], "page": { "cursor": null | "opaque" } }.
- Errors: { "error": { "code": "STRING", "message": "User-readable", "details": [] } }, appropriate 400/401/403/404/409/422/429/500.
- IDs: UUID strings. Money: integer minor units, currency ISO-4217; timestamps UTC ISO-8601. Quantities: integers in v1 (weighted goods later).

## Identity and tenants
POST /auth/register, /auth/login, /auth/logout
GET /auth/me
GET /organization, PATCH /organization
GET /stores, POST /stores, PATCH /stores/:id
GET /registers, POST /registers
GET /team; POST /team/invitations; PATCH /team/:memberId

## Catalog and inventory
GET /categories, POST /categories
GET /products?search=&cursor=&categoryId= ; POST /products ; GET /products/:id ; PATCH /products/:id
GET /variants?sku=&barcode=&productId= ; POST /variants ; PATCH /variants/:id
POST /catalog/imports (CSV intake + validation and preview)
GET /inventory?storeId=&cursor= ; GET /inventory/movements ; POST /inventory/adjustments
POST /inventory/transfers ; POST /inventory/transfers/:id/receive

## Register, sales and payments
POST /register-sessions/open ; GET /register-sessions/active?registerId= ; POST /register-sessions/:id/close
GET /orders?storeId=&cursor=&from=&to= ; GET /orders/:id
POST /checkout with Idempotency-Key header and { registerSessionId, idempotencyKey, lines:[{variantId,quantity,discountMinor?}], tender:{method,amountMinor} }
- Allowed v1 tender methods: cash, external_card and manual_upi. 'manual' means cashier-confirmed, not payment-gateway-verified.
- Server ignores any browser-submitted price, final total, tax or stock quantity.
- Server computes totals, checks active session, role, stock, policies and amount; writes sale, line snapshots, confirmed manual payments, movements and outbox transactionally.
- Duplicate idempotency key + identical body returns original receipt; same key with different body returns 409.
- Stock must not go negative for stock-tracked, non-backorder products unless an explicit authorized policy exists.
POST /orders/:id/returns (bounded quantities; reason, restock policy, refund tender)
GET /orders/:id/receipt (print-safe data)
GET /reports/summary?storeId=&from=&to=
GET /reports/products?storeId=&from=&to=

## Customers and WooCommerce
GET /customers, POST /customers, GET /customers/:id, PATCH /customers/:id
POST /integrations/woocommerce/connect (URL and scoped API credentials; encrypted at rest)
GET /integrations/woocommerce/status
POST /integrations/woocommerce/sync
POST /webhooks/woocommerce/:connectionId (HMAC-verified; never require browser cookie)
GET /integrations/woocommerce/events (last sync, retries, errors)

## Reconciliation and concurrency
- Authenticated operations require tenant/store checks in every query.
- Atomic checkout needs integration tests for duplicate requests and two registers selling last unit.
- Sync uses signed webhook inbox, event ID deduplication, D1 outbox and reconciliation jobs.
- Errors must be explicit: OFFLINE_PROVISIONAL, STOCK_CONFLICT, SESSION_CLOSED, PAYMENT_PENDING, DUPLICATE_IDEMPOTENCY_CONFLICT.
