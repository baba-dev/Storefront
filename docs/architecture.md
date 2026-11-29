# Architecture and invariants

## Overview
Storefront is a single-origin SPA + Worker API. Vite serves the register and back-office application, and Cloudflare Workers handles /api/* while serving static assets from the same deployed Worker. D1 is the authoritative database; R2, Queues, and Durable Objects are optional integrations to add when required.

## Security invariants
1. Every merchant read/write MUST be authenticated and filtered by organization_id. Never trust organizationId or role sent by the browser.
2. Membership, store access and permission checks occur server-side. Manager and cashier access are separately scoped.
3. Register opening, closing, refunds and inventory adjustments produce immutable audit events.
4. Server computes final price/tax from authoritative records. Client totals are previews only.
5. Checkout must be atomic, idempotent and concurrency-safe; recorded payments must reconcile with order totals. Never trust browser-supplied prices.
6. No unauthenticated business endpoints, no seeded production admin credentials and no sensitive secrets in the client.
7. Do not expose live payment pathways until real provider verification and reversal/reconciliation behavior are implemented.
8. Offline checkout is provisional until accepted, and cannot guarantee global stock. Clearly communicate these constraints.
9. A sync webhook is untrusted until signature validation. Never let WooCommerce overwrite stock without field ownership rules.
10. Production launch requires load/concurrency tests, restore drills and monitoring of Cloudflare hard quotas.

## Code ownership during parallel development
- PR-A: api routes, database migrations, domain invariants, auth, checkout and WooCommerce.
- PR-B: React application, UI system, PWA, client state, offline UX and frontend tests.
- Shared Zod contracts: PR-A owns changes; PR-B consumes them. Contract changes must be reviewed and coordinated.
- Avoid edits to the same files in parallel. PR-B uses the existing endpoints and typed contracts; mock data only for explicitly marked demo surfaces.

## Deployment boundary
Create real D1 resources separately per environment and replace placeholder D1 IDs. Remote migrations MUST NOT be applied automatically from unreviewed feature PRs. Production deployment requires manual approval.
