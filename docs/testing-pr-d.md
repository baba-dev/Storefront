# PR-D: real Worker end-to-end and commerce contract gates

This gate closes the major test gap in [issue #2](https://github.com/baba-dev/Storefront/issues/2): the production-built Storefront SPA, Worker routes and local D1 all run under **one real same-origin localhost Worker**, with no network mocks or demo database.

## Scope and ownership

- Owned by PR-D: `apps/web/e2e-worker/**`, `apps/web/playwright.worker.config.ts`, and `.github/workflows/worker-e2e.yml`.
- Claude's issue #3 / PR #9 owns the UI, component changes and its `apps/web/e2e-real/**` suite. Do not duplicate its UI fixes in this track.
- The existing `apps/web/e2e/**` suite remains a separate mocked UI regression gate.
- This PR intentionally changes **no application implementation, shared API contract, database migration, or deployment configuration**.

## Tests

| CI job | Real-backend assertions |
| --- | --- |
| `merchant` (2 tests) | Browser signup, existing store/register, CSV import, stock, shift, cash checkout, server receipt, order/stock/report and shift reconciliation; anonymous browser access rejected |
| `contracts` (4 tests) | Cross-tenant data access and customer attribution; CSRF; concurrent last-unit stock; duplicate and changed idempotency keys; partial return and stock refund cap; closed register; session revocation |
| `recovery` (2 tests) | Browser loses response *after the Worker commits checkout* then retries the **same idempotency key** and sees one order; a revoked session cannot complete a cart checkout |

The suite does **not** call `page.route` to mock a successful API response. Only the recovery test intentionally aborts the **browser-visible** response *after* forwarding the request to the actual Worker. Successful records are verified by querying real local D1 via the API.

## Why the CI job is split

Production signup rate limits apply in development. Running eight tests sequentially against one persistent D1 and source IP exhausts that limit. CI uses independent disposable runners for `merchant`, `contracts`, and `recovery`. Rate limiting is **not relaxed, disabled, or spoofed**. All tests run sequentially within their own job (`workers: 1`) to make transaction interactions deterministic.

## Run locally

Use a **disposable checkout/worktree** with its own local Wrangler D1 state. Avoid running this against your regular development database.

```sh
pnpm install
pnpm build
# Local .dev.vars is gitignored. This example is FOR LOCAL TESTING ONLY.
# Use your own random 32+ character SESSION_PEPPER and APP_ENV=development.
pnpm db:local
pnpm --filter @storefront/web exec playwright install chromium
pnpm --filter @storefront/web exec playwright test --config playwright.worker.config.ts e2e-worker/merchant.spec.ts
```

Repeat individual suites only with appropriate isolated state, because signup throttling is intentionally enforced.

The Playwright configuration starts the Worker on `127.0.0.1:8787`/localhost and serves the built SPA and API under the same origin. It does not accept a remote test-server URL. The test uses synthetic merchants and manually attested cash, never real payment credentials.

## Release-gate interpretation

A green PR-D CI establishes meaningful coverage but **does not** prove:
- Production email delivery, secrets management, R2 provisioning or recovery drills;
- Third-party WooCommerce reconciliation and real gateway settlement;
- Full offline multi-device conflict/stock convergence and real hardware;
- Comprehensive penetration testing, load/performance limits, or every role × route permission.

The user must separately authorize deployment and production transaction processing. Do not mark these pending release gates complete based on this CI.

## Verification links

- First fully green 3-job real Worker run: https://github.com/baba-dev/Storefront/actions/runs/46383718775
- Original issue: https://github.com/baba-dev/Storefront/issues/2
- PR-D: https://github.com/baba-dev/Storefront/pull/8
- Claude's separate Issue #3 work: https://github.com/baba-dev/Storefront/pull/9
