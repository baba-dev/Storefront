# PR-E commerce integrity and security audit (baseline 2026-11-30)

Source: `main` at `54712e8973d1bf4a12d38bfa81a6da3c57df0bdb`.

## Highest-risk findings, before reproduction
- Refunds currently have no mandatory idempotency contract, and their proportional cents allocation is computed using floating point on pre-read returned quantities. SQL triggers guard oversold quantities but concurrent partial returns need a stale-snapshot guard.
- Register cash movements are pre-checked against an open shift, but no database trigger rejects movements committed after a concurrent close.
- Cash refunds currently reduce expected cash on the original order's register session even after that session closes, changing historical reconciliation.
- Orders support only additive tax. Existing products must remain tax-exclusive when introducing inclusive prices; store historical tax mode and taxable basis per line.
- Duplicate RBAC policies exist in `packages/domain/src/permissions.ts` and `apps/api/src/types.ts`. Backend route policy should share one canonical function.
- Current currency input allows arbitrary three-letter codes, despite monetary display/decimal-unit assumptions. Define a supported currency-scale set and verify zero-, two- and three-decimal amounts.
- Manual external card/UPI is cashier attestation only; never imply third-party settlement.
- Stock transfers and receipts use SQL guards; repeat high-contention tests rather than infer race safety from code.
- Production email verification uses the external provider; test token lifecycle and abuse protections without actual email delivery.

## Completion and release gates
1. No known P0 tenant-access or monetary mutation defect remains.
2. No duplicate cash refund, stale register movement, or negative stock on repeated concurrency.
3. Server-owned quotes and receipts retain tax mode, currency, discount, actor, and attestation context.
4. Endpoint-role manifest covers public/authenticated, object ownership and non-owner capabilities.
5. New real Worker negative/concurrency tests pass without weakening rate limiting.
6. Existing PR-D, unit, mock UI, D1 migrations and build stay green.
7. No deployment or production settlement claim, and PR requires review.
