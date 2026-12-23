# PR-A commerce backend — implementation status

Last updated: 2026-11-30. Branch: feat/pr-a-commerce-engine, draft PR #4. This is an **implementation / integration preview**, NOT an approved live-sales release.

## Implementation available on this branch

**Identity and tenancy**
- POST /api/v1/auth/register — body: {email,password,organizationName,storeName,currency?}. Local development: creates the owner and first store/register with an authenticated session. Production-like environments require configured email verification, and return 202 {data:{verificationRequired,email}}.
- POST /api/v1/auth/login, /auth/logout, /auth/select-organization.
- GET /api/v1/auth/me (includes organizationId, role, organizations, csrfToken and emailVerified).
- POST /api/v1/auth/verification/resend, /auth/verify-email, /auth/forgot-password, /auth/reset-password.
- POST /api/v1/auth/invitations/accept — invited employee can accept using token/password.
- GET/PATCH /api/v1/organization; GET/POST/PATCH /stores; GET/POST /registers.
- GET /team; POST/GET /team/invitations; PATCH/DELETE /team/:id.

**Catalog and inventory**
- GET/POST /categories; GET/POST /products; GET/PATCH /products/:id.
- GET/POST /variants; PATCH /variants/:id. SKUs and barcodes unique within an organization.
- POST /catalog/imports — dry-run by default; batch max 50 products; use {storeId,rows:[{name,sku,priceMinor,barcode?,taxRateBps?,initialStock?}],dryRun:false} for a committed import. Requires storeId when any initialStock>0.
- GET /inventory; GET /inventory/movements; POST /inventory/adjustments.
- GET/POST /inventory/transfers; POST /inventory/transfers/:id/receive. Movement/ledger constraints enforced by D1.
- GET/POST /customers; GET/PATCH /customers/:id.

**Register, transactions and reporting**
- POST /register-sessions/open; GET /register-sessions/active?registerId=.
- GET /register-sessions/:id/summary, POST /register-sessions/:id/cash-movements, POST /register-sessions/:id/close.
- POST /checkout — body {registerSessionId,idempotencyKey,lines:[{variantId,quantity,discountMinor?,serialItemIds?}], tender | tenders (1-5 split lines), expectedPayableMinor?, quoteToken?}; tender line {method:'cash'|'external_card'|'manual_upi',amountMinor,attestedByCashier?,reference?}. POST /checkout/quote returns a signed server quote. The Idempotency-Key header must match the body. Server-side variant price, tax, available-stock and session checks; one D1 transactional batch creates order, immutable lines, manual payment, stock ledger, idempotency record and sync outbox.
- GET /orders; GET /orders/:id; GET /orders/:id/receipt; POST /orders/:id/returns.
- GET /reports/summary?storeId=&from=&to=; GET /reports/products?from=&to=. from/to are currently Unix seconds.
- No integrated payment-gateway confirmation; electronic method labels mean the **cashier attested** the payment externally. No automatic actual fund movement on refund.

**Inventory intelligence, operators and receipts (added after the first preview)**
- Counts, serials/IMEI, batches/expiry, bundles, weighted items, reorder policies and valuation: see the Inventory intelligence paragraph in docs/api-contract.md.
- POST /auth/pin-switch, /auth/manager-override, /team/me/pin; GET /team/operators, /audit-log, /reports/cashiers, /pos/bootstrap.
- Receipt sharing (private links, email, gift receipts, revoke), customer display pairing, offline recovery reviews, bulk catalog updates and import jobs.

**Purchasing**
- GET/POST/PATCH /suppliers and /suppliers/:id.
- GET/POST /purchase-orders; GET /purchase-orders/:id.
- POST /purchase-orders/:id/receive, with Idempotency-Key and {idempotencyKey,items:[{itemId,quantity}]}; concurrent-quantity guard, purchase receipts and inventory movements.

**Billing, media and integration**
- GET /billing/plan: read-only plan, resource quotas and current counts; subscription processor not connected.
- POST /media raw image/png,image/jpeg,image/webp max 2 MB, GET /media/:id. Requires an R2 MEDIA binding; otherwise returns STORAGE_UNAVAILABLE.
- WooCommerce: POST /integrations/woocommerce/connect, POST /integrations/woocommerce/sync {page}, POST /integrations/woocommerce/sync-orders {page}, POST /integrations/woocommerce/push-stock {limit}, GET /integrations/woocommerce/status, /events, /orders.
- POST /webhooks/woocommerce/:connectionId accepts signed WooCommerce HMAC payload and deduplicates delivery. It currently **stores** the webhook into an inbox; a production-quality queue/processor and reconciliation automation are not complete.

## Auth and response contract
- All routes are same-origin /api/v1 except GET /api/health. Public routes are only /auth/register, /auth/login, /auth/verify-email, /auth/forgot-password, /auth/reset-password, /auth/verification/resend, /auth/invitations/accept and signed WooCommerce webhook.
- Session is HttpOnly SameSite=Lax cookie named storefront_session. Non-GET authenticated operations require X-CSRF-Token from /auth/me; do not store session tokens in localStorage.
- Business scope comes from the server-validated session and membership; never accept UI-supplied organizationId to authorize a request.
- Responses follow {data:...} and failures {error:{code,message,details:[]}}.
- Money values are integer minor units; POS quantities are integers (weighted items use scaled integer units via the variant's quantityScale/quantityStep). D1 timestamps are Unix epoch seconds. The frontend should format them to ISO/local time.

## How to validate
```sh
corepack enable
pnpm install
cp apps/api/.dev.vars.example apps/api/.dev.vars
# replace SESSION_PEPPER; set APP_ENV=development for local test only
pnpm db:local
pnpm dev:api
# In a separate shell: pnpm dev:web
# CI additionally executes: node tests/api-smoke.mjs against local Wrangler + D1
```

## Security and release blockers
- This PR is not a bank-grade payment service; manual card/UPI claims are cashier-attested and returns don't send funds through a payment provider.
- Email verification, recovery and invitations require EMAIL_FROM, APP_BASE_URL and either SMTP_HOST/SMTP_USER/SMTP_PASSWORD (implicit TLS, default port 465) or RESEND_API_KEY. Receipt-by-email remains Resend-only.
- No complete offline transaction reconciliation service, durable queue processor, auto Woo webhook processing, variable-product Woo import or full e-commerce refund/cancellation reconciliation.
- R2 binding must be provisioned; project currently ships no live R2 credentials or buckets.
- Review Cloudflare Free hard quotas and PBKDF2 CPU before live operation. Prefer Workers Paid, workload tests, backups, observability and disaster-recovery drills.
- Provider/client integration, country-specific tax and rounding, verified payment receipts, secure mail rate limits and independent security audit remain launch gates.
- CI smoke tests use synthetic owners, cash and inventory in **local D1 only**, never real commerce.
