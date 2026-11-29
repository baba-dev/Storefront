# Midnight parallel delivery plan

## Branch topology
- Bootstrap: chore/bootstrap-cloudflare-stack -> main (must merge first)
- PR-A: feat/pr-a-commerce-engine -> main AFTER bootstrap merges
- PR-B: feat/pr-b-claude-retail-experience -> main AFTER bootstrap merges

PR-A and PR-B may begin from the bootstrap commit before it is merged. In that case open draft PRs against the bootstrap branch and re-target them to main after bootstrap merge. Never merge a feature PR into another feature PR.

## Owner A — ChatGPT / Codex / backend engineer
Owns apps/api, packages/db, packages/domain, packages/contracts and migrations:
- Verified multi-tenant authentication: register/login/logout, secure sessions, email verification strategy, organization and store RBAC.
- Products/variants/categories, stores/registers, customers, CRUD/search/import, tenant isolation and stable Zod contracts.
- Order engine, payments, cash shifts, returns/refunds, inventory ledger and adjustments.
- Server-side tax/discount rules, integer money, idempotency, transactional stock guards and concurrency tests.
- WooCommerce optional integration: authenticated connection, webhooks, mapped SKUs and stock location, outbox and reconciliation.
- Reporting queries, billing entitlements skeleton, audit logs, rate limits, observability, API integration tests.

## Owner B — Claude / frontend engineer
Owns apps/web and packages/ui:
- Complete authenticated application: login, setup wizard, store/register selector, role-gated navigation.
- Cashier experience: barcode, categories, search, cart, customer assignment, discounts, payment UI, receipts, held sales, returns, cash close.
- Merchant experience: catalog/variants/media, inventory movements, orders, customers, suppliers placeholder, reports, settings, WooCommerce setup.
- Real typed API integration with error/retry handling; no fabricated live statuses.
- Offline-first read caches, explicit provisional cash-sale queue, conflict resolution UI, installable PWA, secure local state.
- Responsive/touch/keyboard access, light/dark consistency, polished loading/empty/error states and frontend E2E tests.

## Merge contract
1. Both owners use docs/api-contract.md. PR-A creates Zod schemas; PR-B consumes them via the workspace package.
2. PR-A publishes a test environment OR uses Wrangler locally. PR-B may use isolated mock-service fixtures with clearly marked demo state.
3. Do not modify each other's owned paths. Request contract changes via comments on the two task issues.
4. Each PR must pass pnpm typecheck, pnpm test, pnpm build, and its targeted tests.
5. PR-A and PR-B must merge into main independently. Any schema-dependent UI behavior is feature-gated until integrated.
6. Final integration hardening / security acceptance may require additional PRs. Two PRs are delivery targets, not a guarantee of production readiness.

## Critical sequence
A1 auth+tenant+catalog contracts -> B1 onboarding/catalog.
A2 checkout+stock+shifts -> B2 register/receipt.
A3 WooCommerce+reports+returns -> B3 integrations/reports.
Then cross-branch integration and E2E acceptance.
