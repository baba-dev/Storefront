# PR-A backend implementation status

## Active authenticated endpoints
- POST /api/v1/auth/register, /auth/login, /auth/logout and /auth/select-organization
- GET /api/v1/auth/me
- GET/PATCH /api/v1/organization
- GET/POST/PATCH /api/v1/stores
- GET/POST /api/v1/registers
- GET /api/v1/team
- GET/POST /api/v1/categories, /products, /variants, /customers
- GET/PATCH /api/v1/products/:id, PATCH /variants/:id, PATCH /customers/:id
- GET/POST /api/v1/inventory, /inventory/movements, /inventory/adjustments
- POST /api/v1/register-sessions/open, GET /register-sessions/active
- GET /register-sessions/:id/summary, POST /register-sessions/:id/close, POST /register-sessions/:id/cash-movements
- POST /api/v1/checkout (idempotent, guarded checkout)
- GET /api/v1/orders, /orders/:id, /orders/:id/receipt
- POST /api/v1/orders/:id/returns
- GET /api/v1/reports/summary, /reports/products

## Usage
- Copy apps/api/.dev.vars.example to apps/api/.dev.vars and generate SESSION_PEPPER.
- pnpm db:local, pnpm dev:api, pnpm dev:web.
- Auth registration expects { email,password,organizationName,storeName,currency? }; login expects { email,password }.
- Successful auth returns data.csrfToken and sets storefront_session HttpOnly cookie.
- All modifying authenticated calls must include X-CSRF-Token and same-origin requests.
- Checkout requires matching UUID in Idempotency-Key header and body.idempotencyKey.

## Important limitations
- PBKDF2 password hashing runs with a high CPU cost; production may require Workers Paid.
- Email verification/password recovery, invitation workflow, WooCommerce full sync, provider-verified integrated card payments and proper full offline checkout remain release blockers.
- "manual" payment confirmation records cashier attestation, not third-party processing.
- Discount and taxes must be reviewed for each sales region before merchant production use.
- Free-tier quotas may halt live checkout. Production requires paid-capacity and recovery plans.
