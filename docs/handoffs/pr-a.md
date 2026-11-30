# PR-A — Commerce engine implementation track

**Owner:** ChatGPT/Codex developer. **Issue:** https://github.com/baba-dev/Storefront/issues/2

Read AGENTS.md, docs/api-contract.md and docs/parallel-delivery.md before coding.

## First changes supplied in this branch
- Pure stock guards, authoritative quote calculations and unit tests. These are NOT a replacement for D1 atomic checkout.
- Future commits must implement validated identity, D1 business routes and transactional checkout with negative tests.
- Integration contract is frozen in docs/api-contract.md until changed in coordination with PR-B.

## Suggested implementation order
1. Email/session auth, CSRF, tenant membership and verified organization context.
2. Tenant-safe catalog, inventory, store/register APIs and onboarding.
3. Stock-safe atomic checkout, idempotency, cash shifts, refunds and receipts.
4. WooCommerce connector, reporting and plan limits.
5. Security/concurrency/load tests, cloud quota monitoring and API docs.

## Definition of done
See issue #2 for comprehensive acceptance criteria. Do not merge if cross-tenant test, duplicate checkout test or simultaneous last-stock-unit test fails.
