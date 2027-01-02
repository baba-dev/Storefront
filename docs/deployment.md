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

## Online shop (migrations 0052 to 0054)

The public shop is part of the same Worker; it lives at `/shop` (each demo outlet has its own sample shop at `/shop/demo/<slug>`, for `toys`, `grocers`, `mall`, `pharmacy` and `electronics`; they run entirely in the visitor's browser and never call the API. A demo order is kept in that browser for 24 hours and appears under Online orders in the same outlet's demo, where it can be confirmed or cancelled. Nothing reaches a real shop, and `/shop/demo` itself opens the toys shop). It is online-only by design: it registers no service worker and has no offline catalogue.

**Order of operations.**
1. Apply `0052_online_shop.sql` and `0053_shop_order_tax_snapshot.sql` through the protected migration workflow **before** the new Worker is deployed. Both are additive. The same goes for `0054_shop_experience.sql` (featured products and the shop headline, additive): a Worker with those features fails every shop and product request until it is applied, while the previous Worker runs unchanged on the new columns.
2. Deploy the Worker.
3. Set `SHOP_ORGANIZATION_ID` explicitly (see "One shop, one organization"). Without it the oldest organization owns the shop, so whoever registered first owns it; setting the variable closes that window.
4. Only then let the merchant open the shop (Settings, Shop, "Shop is open"). Orders placed by a Worker that ran between the two migrations would carry no tax snapshot.
5. Dev databases that applied the earlier names (`0051_online_shop`, `0052_shop_order_tax_snapshot`) must be rebuilt: delete the local D1 state and run `pnpm db:local` from scratch. (`0051_reporting.sql` belongs to main.)

**Merchant settings.** Pick the fulfilment store and at least one of pickup, cash on delivery or UPI. For UPI enter the UPI id (for example `shopname@bank`) and payee name; payment links are rupee-only, and a UPI order in another currency is refused. Only one shop can be open per deployment (`409 SHOP_ALREADY_ENABLED`).

**One shop, one organization.** A deployment serves one merchant, so the shop is bound to exactly one organization: the one named by the Worker variable `SHOP_ORGANIZATION_ID`, or, when that is unset, the oldest organization in the database (the first account created on the deployment). Only that organization can turn the shop on (`PUT /shop-settings` from any other organization is `403 SHOP_NOT_AVAILABLE`), and the public shop never serves any other organization's settings, even if a row were enabled. This matters because registration is open whenever mail is configured: without the binding a stranger who signs up could publish a shop on the merchant's domain. If the merchant's organization is not the oldest one (for example a test account was created first), set `SHOP_ORGANIZATION_ID` to its id (`"vars": {"SHOP_ORGANIZATION_ID": "<organization id>"}` in `wrangler.jsonc`, or `wrangler secret put`); it is not a secret. Enabling the shop as the bound organization automatically closes any other organization's stray open shop row (only its `enabled` flag changes; its settings and orders are untouched), so changing the binding never locks the real merchant out with `SHOP_ALREADY_ENABLED`. With `APP_ENV=development` the binding is not enforced and nothing is closed. The sample at `/shop/demo` runs in the browser and creates no organization.

**Optional configuration.**
- `APP_BASE_URL` (https) is needed for the status link in order emails; without it shoppers who gave an email get no link and rely on the page they were sent to. Email itself needs the mail provider settings described above.
- `TURNSTILE_SECRET`: **do not set it yet.** The shop UI has no Turnstile widget, so every shop order would be refused with `403 BOT_CHECK_FAILED` until a widget ships. The server side is ready and tested.

**Things to know before opening the shop.**
- The status link token is an HMAC keyed with `SESSION_PEPPER`, but only its hash is stored at placement. Rotating the pepper leaves links already issued working. Links emailed after the rotation for orders placed before it, and the token returned when an old order's placement is replayed, are derived with the new pepper and give 404.
- While the shop is closed, every public shop endpoint, including order status pages, returns 404. Existing orders are unreachable to shoppers until it is reopened.
- A filled hidden `website` field (the honeypot) returns a fake success and creates no order. Browser autofill can fill it on rare occasions, which would drop a real shopper's cart.
- Unpaid orders hold their stock until the merchant cancels them. There is no automatic expiry.
- Order placement is throttled to 5 orders per client address per 15 minutes. The key is the IPv4 address, or the /64 prefix of an IPv6 address (an IPv4-mapped IPv6 address counts as its IPv4 address), so a client cannot get around it by rotating through addresses of its own network. A shop behind one shared address (an office or a mobile carrier's NAT) shares the allowance.
- **Stock counts and reserved online orders.** Placing an online order takes its items out of the on-hand stock straight away, while the goods are still on the shelf until the order is handed over. A physical count of the shelf therefore shows more than the system, and approving that count as it is would add the reserved units back as phantom stock, so the shop could sell goods that are already promised. Before counting, add the items from open online orders (not completed or cancelled) to the shelf figure, or set those goods aside first. The Online orders page shows a reminder while any order is open. The stock model is unchanged.
- Cancelling an order that is already marked completed (but whose payment was never confirmed) puts its items back in stock. The cancel dialog warns about it; only do it if the goods were not handed over.
- Payment is never taken online. The merchant confirms it by hand, which creates a normal sale.

## Customer wallet migration 0055

Before release, stop checkout, return, exchange and customer writes, capture a restorable D1 backup and rehearse on a populated copy. Apply `0055_customer_wallet.sql` (after 0051 to 0054) before serving the updated Worker and web bundle. The migration adds columns, an immutable event table and views. It replaces the legacy refund insertion and completion triggers while retaining historical payout rows and cash guards. Confirm existing refund totals, open drawers and historical receipts on the copy. Run the local API smoke and merchant browser suite. Keep loyalty paused until the merchant configures earning, redemption and manager PINs.

If rollout fails before accepting writes, revert the bundle and restore the verified pre-migration snapshot during the write freeze. After any new transactions, stop affected writes and roll forward. An old Worker cannot interpret the credit payout view and restoring an earlier database could lose sales. Reconcile wallet balances, refund allocations, order totals, stock and drawers against the journal before reopening. Pausing loyalty preserves outstanding credit and previously earned points. It does not disable credit redemption.
