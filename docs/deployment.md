# Cloudflare deployment and validation

This document is for **development/preview environments only**. PR-A is not authorized to process live merchant transactions.

## Local environment
1. Install Node 24, Corepack and pnpm, then run `corepack enable && pnpm install`.
2. Copy `apps/api/.dev.vars.example` into `apps/api/.dev.vars` (gitignored). Set `SESSION_PEPPER` to a fresh random string at least 32 characters and `APP_ENV=development` **only on localhost**.
3. Run `pnpm db:local` to apply all D1 migrations.
4. Run `pnpm dev:api` to start Wrangler Worker on http://localhost:8787.
5. Run `pnpm dev:web` in another terminal for the React SPA on http://localhost:5173.
6. Run `pnpm typecheck && pnpm test && pnpm build`; CI also runs local D1 migration and runtime API smoke tests.

## Cloudflare preview environment
1. Create a new D1 database dedicated to Storefront. Replace the all-zero D1 placeholder in `apps/api/wrangler.jsonc` with its real database ID; do not commit private account secrets.
2. Create a distinct R2 bucket, if product media is needed. Bind it as `MEDIA`. Without the binding, image APIs fail closed with 503; the rest of the POS backend can run without it.
3. Configure Worker secrets with `wrangler secret put`: SESSION_PEPPER (mandatory). WOO_ENCRYPTION_KEY (32 random bytes, base64) is mandatory for WooCommerce connections. EMAIL_FROM, APP_BASE_URL (https URL) and one mail provider are mandatory for production account verification, recovery and invitations. Provider A (preferred for Baba infrastructure): authenticated SMTP with implicit TLS via SMTP_HOST (e.g. `mx.bababuilds.com`), SMTP_PORT (default 465; port 25 is blocked on Workers and STARTTLS is unsupported), SMTP_USER and SMTP_PASSWORD; EMAIL_FROM must be that mailbox or an address it may send as, and the host must be DNS-only (not Cloudflare-proxied) with a valid certificate for its name. Provider B: RESEND_API_KEY. SMTP wins when both are set; there is no fallback after a failure. Team receipts emailed from the register still use Resend.
4. Keep APP_ENV=production (or other non-development). Do not expose the local development override publicly.
5. **Staging D1 migrations are not run by a normal deployment.** Use the separately approved GitHub `Staging D1 migration (manual, backup and restore gated)` workflow after configuring the private R2 backup bucket, proven local restore and required environment reviewers. See [PR-I staging runbook](operations/staging-readiness.md). Production remains separately authorized.
6. After a successful approved staging migration, rerun `Deploy staging` from current `main`; it fails closed if any migration remains unapplied. `pnpm deploy` by itself is for operator-controlled preview environments only.
7. Use Cloudflare Workers Paid and appropriately sized D1 capacity before relying on Storefront for actual merchants. Free-tier hard quotas can interrupt checkout.

## Critical operational checks
- Test user signup/email verification, login, logout, CSRF, tenant and role isolation.
- Stress two registers selling the final unit; reject the loser and preserve one completed order.
- Test duplicate Idempotency-Key retries and mismatch conflicts; verify refunds and partial goods receipts never double-increment stock.
- Exercise webhook signatures, retries and eventual reconciliation; WooCommerce connector is still a partial implementation.
- Verify all R2 access is tenant-private and large payloads are rejected.
- Confirm private R2 backup verification, remote restore drill, health and audit alert delivery, Cloudflare quota monitoring, and on-call procedures before live merchant onboarding. The workflows exist, but their remote acceptance is still an operator gate.

## Secrets hygiene
- Never put live credentials, session peppers or D1/R2 administrator keys in repository files or public frontend variables.
- `.dev.vars` is local-only and gitignored; rotate secrets and revoke sessions when compromised.
- Use separate production/preview D1 and R2 resources. Verify redirect domains and email sender identity.

## PR-A receipt and scan migrations

Back up D1 and rehearse the restore before applying 0049 then 0050 through the protected workflow. Both are additive. Verify a standard and a gift link, store membership, a legacy label, a new SF label, one weighted lookup and a rejected second approval on staging. Check the optional MEDIA binding with a small logo. Existing labels are preserved. To detect pre-existing overlap without exposing identifiers, count rows from `exact_scale_codes e JOIN variants v ON v.organization_id=e.organization_id AND v.scale_plu=e.plu` for the affected organization. Review matches with the merchant before changing identifiers.

For application rollback, restore the prior Worker and retain the extra schema and issued codes. Old clients should use auto/Code 128 for SF labels. Do not drop the reservation triggers during live writes. If schema restoration is required, pause writes and reconcile post-backup transactions under the restore runbook.

## Customer wallet migration 0051

Before release, stop checkout, return, exchange and customer writes, capture a restorable D1 backup and rehearse on a populated copy. Apply 0051 before serving the updated Worker and web bundle. The migration adds columns, an immutable event table and views. It replaces the legacy refund insertion and completion triggers while retaining historical payout rows and cash guards. Confirm existing refund totals, open drawers and historical receipts on the copy. Run the local API smoke and merchant browser suite. Keep loyalty paused until the merchant configures earning, redemption and manager PINs.

If rollout fails before accepting writes, revert the bundle and restore the verified pre-migration snapshot during the write freeze. After any new transactions, stop affected writes and roll forward. An old Worker cannot interpret the credit payout view and restoring an earlier database could lose sales. Reconcile wallet balances, refund allocations, order totals, stock and drawers against the journal before reopening. Pausing loyalty preserves outstanding credit and previously earned points. It does not disable credit redemption.
