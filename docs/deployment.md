# Cloudflare deployment and validation

This document is for **development/preview environments only**. PR-A is not authorized to process live merchant transactions.

## Local environment
1. Install Node 24, Corepack and pnpm, then run \`corepack enable && pnpm install\`.
2. Copy \`apps/api/.dev.vars.example\` into \`apps/api/.dev.vars\` (gitignored). Set \`SESSION_PEPPER\` to a fresh random string at least 32 characters and \`APP_ENV=development\` **only on localhost**.
3. Run \`pnpm db:local\` to apply all D1 migrations.
4. Run \`pnpm dev:api\` to start Wrangler Worker on http://localhost:8787.
5. Run \`pnpm dev:web\` in another terminal for the React SPA on http://localhost:5173.
6. Run \`pnpm typecheck && pnpm test && pnpm build\`; CI also runs local D1 migration and runtime API smoke tests.

## Cloudflare preview environment
1. Create a new D1 database dedicated to Storefront. Replace the all-zero D1 placeholder in \`apps/api/wrangler.jsonc\` with its real database ID; do not commit private account secrets.
2. Create a distinct R2 bucket, if product media is needed. Bind it as \`MEDIA\`. Without the binding, image APIs fail closed with 503; the rest of the POS backend can run without it.
3. Configure Worker secrets with \`wrangler secret put\`: SESSION_PEPPER (mandatory). WOO_ENCRYPTION_KEY (32 random bytes, base64) is mandatory for WooCommerce connections. RESEND_API_KEY, EMAIL_FROM, and APP_BASE_URL (https URL) are mandatory for production account verification, recovery and invitations.
4. Keep APP_ENV=production (or other non-development). Do not expose the local development override publicly.
5. Apply reviewed D1 migrations with \`pnpm db:remote\` after taking backups / validating rollback. Migrations are forward-only; destructive changes require a planned restoration strategy.
6. Run \`pnpm deploy\` only after validating bindings, contracts, hosted origin, access rules, logs, and environment separation.
7. Use Cloudflare Workers Paid and appropriately sized D1 capacity before relying on Storefront for actual merchants. Free-tier hard quotas can interrupt checkout.

## Critical operational checks
- Test user signup/email verification, login, logout, CSRF, tenant and role isolation.
- Stress two registers selling the final unit; reject the loser and preserve one completed order.
- Test duplicate Idempotency-Key retries and mismatch conflicts; verify refunds and partial goods receipts never double-increment stock.
- Exercise webhook signatures, retries and eventual reconciliation; WooCommerce connector is still a partial implementation.
- Verify all R2 access is tenant-private and large payloads are rejected.
- Set up D1 recovery, independent backups, alerting, rate limits, rollbacks, and operations runbook. None are claimed to be complete in this PR.

## Secrets hygiene
- Never put live credentials, session peppers or D1/R2 administrator keys in repository files or public frontend variables.
- \`.dev.vars\` is local-only and gitignored; rotate secrets and revoke sessions when compromised.
- Use separate production/preview D1 and R2 resources. Verify redirect domains and email sender identity.
