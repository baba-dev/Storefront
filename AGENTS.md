# Storefront Agent Instructions

Read README.md, docs/architecture.md, docs/api-contract.md and docs/parallel-delivery.md before coding.

## Product
Standalone multi-tenant retail POS SaaS, optional WooCommerce integration, Cloudflare-only hosting. React/Vite/Tailwind/shadcn-compatible UI, Hono/Workers API, D1/Drizzle, R2 for media, IndexedDB offline cache. No WordPress dependency.

## Ownership boundaries
- PR-A owns apps/api/**, packages/db/**, packages/domain/**, packages/contracts/** and D1 migrations. Owns authentication, commerce, stock, integrations, billing primitives, backend tests.
- PR-B owns apps/web/** and packages/ui/**, screenshots, accessibility and frontend tests. Consumes typed API contracts. Avoid changing migrations or auth handlers.
- Changes to shared API contracts require agreement. Never edit the other's owned files without explicit coordination.

## Hard product invariants
1. No anonymous access to tenant data, and no unscoped tenant queries.
2. Cashier-provided totals/prices/tenant or permission claims are untrusted.
3. Checkout, payment posting, stock decrement, idempotency and ledger events must commit atomically or reconcile safely.
4. Never claim offline queued sales are synchronized; never claim payment success before gateway confirmation.
5. Use integer currency minor units, immutable order line snapshots, event-based stock and audited adjustments.
6. WooCommerce credentials are encrypted server-side; webhooks are signed and idempotent. Specify field ownership and reconcile drift.
7. No real billing, live payments or production deployments without reviewed verification and security controls.
8. Cloudflare Free hard limits are not acceptable as a reliability guarantee for busy production registers.
9. Demo data must remain labeled and cannot leak into real merchant data.
10. Every change must include passing tests for its critical paths and explain remaining risks.

## Delivery
Run pnpm install, pnpm typecheck, pnpm test and pnpm build. Add integration/E2E test coverage for each delivered feature. Leave focused commits and a detailed PR description with test results, scope, migrations and blockers. Do not merge without owner review.
