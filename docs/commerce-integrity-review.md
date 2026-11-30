# PR-E commerce correctness and security review

Branch: `feat/pr-e-commerce-integrity-security`. Tracks issue #2.

## Implementation invariants
- Every sale is priced by the Worker from the tenant-scoped catalog. Browser estimates never determine the final ledger amount.
- Monetary amounts and discounts use integer minor units. BigInt is used for intermediate tax and prorated refund operations. Unsupported ISO currency scales are rejected. JPY=0, INR=2, OMR=3 decimal digits.
- Per-variant tax interpretation is `exclusive` (default for all existing records) or `inclusive`. Original tax mode, net taxable value, tax and gross are snapshotted on each order line. Catalog edits do not mutate historical sales.
- Refunds require a matching body and header idempotency UUID. Tenant-scoped request hashes ensure retries return the original refund, and changed payloads return conflict. Stale cumulative returned quantities are rejected at the SQLite trigger boundary. Refund tax and money allocations are based on the ORIGINAL line, not current variant pricing.
- Manual cash refunds require an OPEN register session for the order's store. Closed shifts persist their immutable expected cash and variance at close, and later refunds charge the current cash session.
- Inventory transfers require a matching body/header idempotency UUID; D1 transaction batches and stock guards prevent duplicate movements, over-sends, and duplicate receives.
- External card and manual UPI tenders/refunds require explicit cashier attestation. Ledger payment verification remains `cashier_attested`, never `provider_verified` without actual gateway integration.
- Permission rules are centralized in `@storefront/domain`. Price authority is separate from stock editing; purchasing/supplier records require their own permission. The route-policy manifest checks every declared Worker endpoint for an authorization class; real-Worker tests verify negative access and tenant isolation.

## Local verification
- `pnpm typecheck && pnpm test && pnpm build && pnpm db:local`
- `node tests/verify-route-policy.mjs`
- CI `Storefront CI` executes the existing Wrangler HTTP smoke and mocked UI tests.
- CI `Real Worker browser gate` uses isolated local D1 per suite: merchant, contracts, recovery, integrity, roles, transfers, auth and money.
- Scripts reject external/production origin testing. Email verification tests seed one-use fake token hashes in local D1; no real email or payment is sent.

## Schema changes and recovery
- Migration 0013: refund keys, cash refund shift, refunded tax, stale quantity protection, payment attestation and closed-register snapshot.
- Migration 0014: variant and order-line tax mode with historical default `exclusive`.
- Migration 0015: idempotent inventory transfer keys.
- These are additive, forward-only D1 migrations. Capture a D1 backup BEFORE production rollout. A rollback requires restoring a verified pre-migration database snapshot and coordinating deployment; never assume D1 can undo an `ALTER TABLE`.
- Always test migration on a populated copy as well as a fresh database. New services must be deployed together with matching clients and schemas.

## Outstanding review and production limits
- The original tax on **legacy refund rows** was not independently snapshotted before migration 0013. Existing refund rows receive zero tax initially; any populated deployment requires a separately verified historical backfill/reconciliation before trusting net-tax history.
- Existing payment provider settlement is NOT implemented. External card/UPI remains manually attested; refunds must be carried out in the external terminal/app. Do not imply provider confirmation.
- Tax compliance varies by jurisdiction. Local exemption rules, invoice tax grouping, tax-inclusive discount policies and jurisdiction-specific rounding require external accounting review.
- Weighted products, arbitrary multi-tender payments and cash-denomination rounding remain unsupported.
- WooCommerce retry/reconciliation, offline multi-device stock convergence, production email delivery, R2 controls, Cloudflare load/CPU/quotas and backup/restore rehearsals remain separate release gates.
- Rate-limiting/verification tests are local; email provider delivery, production origin and full penetration testing need controlled staging verification.
- This PR must not be merged or deployed solely because local CI is green. Obtain explicit security/financial approval.

## Reviewer questions
1. Does the refund ledger produce exactly one result for network retries and concurrent attempts?
2. Are post-close shift figures immutable under every cash movement/refund timing?
3. Do cashier/inventory roles lack sensitive pricing, supplier-cost and financial-report access?
4. Are all manual tenders and refunds visibly distinct from verified gateway settlement?
5. Have generated route-policy and real-Worker negative test evidence passed on the exact PR head?
