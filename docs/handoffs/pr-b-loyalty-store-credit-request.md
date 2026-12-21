# Contract change request: store credit and loyalty points (PR-B → PR-A)

**Status:** proposal with product decisions recorded (see "Decisions"); nothing implemented. **Requested by:** PR-B (frontend). **Owner of the change:** PR-A (server, migrations, `@storefront/contracts`).
PR-B will not build local fake balances: in live mode every balance and every redemption must come from the Worker. Until PR-A confirms or amends this, the register shows no loyalty or store-credit UI in live mode.

## Why
Retail POS buyers expect two things the register cannot do today: (1) refund to **store credit** instead of cash or card, and later spend it as a tender; (2) a simple **loyalty points** programme. Both need an append-only server ledger, atomic checkout integration and audit trail. Neither is safe as client state.

## Current state (verified in this repo)
- `tenderMethodSchema = z.enum(['cash','external_card','manual_upi'])` (`packages/contracts/src/index.ts`). Checkout takes `tender` or `tenders[]` (max 5). `refund_payouts.method` has a `CHECK(method IN ('cash','external_card','manual_upi'))` (`migrations/0040_refund_payouts.sql`). `order_payments.method` has no CHECK.
- `customers(id, organization_id, name, email, phone, notes, created_at)`; checkout and orders already carry an optional `customerId`.
- Checkout is server-authoritative (quote, `quoteToken`, `expectedPayableMinor`, idempotency, cash-rounding). Refunds use `refund_payouts` with a payment cap trigger; cash refunds are guarded against the drawer.
- Offline: only provisional **cash** may be queued; split, card and UPI are online-only.

## Proposal 1: store credit

### Ledger
New append-only table `customer_credit_ledger`: `id, organization_id, customer_id, store_id, kind ('issue_refund'|'issue_manual'|'redeem'|'reverse_redeem'|'adjust'), amount_minor` (signed, in the organization currency), `order_id?, refund_id?, actor_id, reason, idempotency_key, created_at`.
- Unique on `(organization_id, idempotency_key)`; unique per `(refund_id, kind)` and `(order_id, kind)` so a replay cannot double-issue or double-spend.
- Balance = `SUM(amount_minor)` per customer. A trigger must reject any insert that would make the balance negative (same style as `refund_payment_cap`).
- Rows are never updated or deleted. Corrections are new `adjust` rows with a reason.

### API
- `GET /customers/:id/credit` → `{data:{balanceMinor,currency,entries:[…]}, page:{cursor}}` (cursor paging like cash movements).
- `POST /customers/:id/credit-adjustments` `{idempotencyKey, amountMinor (signed, non-zero), reason}` with matching `Idempotency-Key`. Needs a manager override token. 201 new, 200 same-key replay, 409 changed payload.
- **Checkout:** add tender method `store_credit`. Requires `customerId` (422 `CUSTOMER_REQUIRED`). Amount must be ≤ balance and ≤ the order total, enforced in the same D1 batch as the order (409 `INSUFFICIENT_STORE_CREDIT`). It never touches the cash drawer and never counts as cash for rounding. Allowed inside `tenders[]` (split).
- **Returns / exchanges:** add payout method `store_credit` to `refund_payouts` (update the CHECK and `refundTender` schema). Requires the order to have a `customerId`, or the request to attach one. Issuing credit counts toward the existing refund payment cap and is idempotent per refund.
- **Receipt and order DTOs:** include `storeCreditAppliedMinor` and, when a customer is attached, `storeCreditBalanceMinor` after the sale.
- **Reports:** `byTender` includes `store_credit`; new `GET /reports/credit-liability?storeId=&asOf=` → outstanding balance total and count of customers with balance (manager+).

### Rules
Online only (reject `store_credit` when the register is offline or the checkout is a provisional replay). No cash-out of credit in v1. No expiry in v1. Balances are per organization and usable at any store (decided).

## Proposal 2: loyalty points

### Settings
`PATCH /organization` gains `loyalty:{enabled:boolean, pointsPerMajorUnit:number (integer ≥1), redeemValueMinorPerPoint:number (integer ≥1), minRedeemPoints:number}`. Disabled by default; changing rules never rewrites past ledger rows.

### Ledger
Append-only `customer_points_ledger`: `id, organization_id, customer_id, kind ('earn'|'redeem'|'reverse_earn'|'reverse_redeem'|'adjust'), points` (signed integer), `order_id?, refund_id?, actor_id, reason, idempotency_key, created_at`; same uniqueness and non-negative-balance rules as above. Rule values used are stored on the row (`rule_json`) for audit.

### Behaviour
- **Earn** on checkout completion when a customer is attached: `floor(netEligibleMinor / 10^currencyDigits * pointsPerMajorUnit)` where `netEligibleMinor` excludes tax, discounts and the portion paid by store credit or points. Computed and written in the checkout batch, never by the client.
- **Redeem:** checkout and quote accept `loyaltyRedeemPoints?: integer`. The server converts it to a discount (`points * redeemValueMinorPerPoint`), caps it at the payable total, includes it in the signed `quoteToken` and in `expectedPayableMinor` validation. 409 `INSUFFICIENT_POINTS`; 409 `LOYALTY_DISABLED`; 422 `CUSTOMER_REQUIRED`. Redemption reduces the taxable base like a line discount (decided).
- **Returns:** reverse earned points proportionally to the refunded eligible amount, and restore redeemed points proportionally (`reverse_earn` / `reverse_redeem`); idempotent per refund. Earned points are destroyed on refund; if they were already spent, reverse what is available, floor the balance at 0 and record the shortfall in `reason` (decided; PR-A to confirm).
- `GET /customers/:id/loyalty` → `{pointsBalance, valueMinor, entries:[…]}`; manual adjust `POST /customers/:id/loyalty-adjustments` (manager override, idempotent).
- Receipt and order DTOs: `loyaltyRedeemedPoints`, `loyaltyEarnedPoints`, `loyaltyBalance`.
- Online only: no earning or redeeming on provisional offline sales until replay; earning then happens at replay time on the server.

## Cross-cutting requirements for PR-A
- **Permissions:** new `credit:read`, `credit:adjust` (manager/owner), and `loyalty:manage` for settings. Cashiers can spend and earn, never adjust. Everything is tenant-scoped and permission-checked on the Worker.
- **Audit:** every ledger write also writes `audit_log` (actor, action, target, detail).
- **Quote integrity:** `quoteSignature` must cover `customerId`, `loyaltyRedeemPoints` and tender mix so a token cannot be reused with a different redemption.
- **Drawer/cash invariants:** audit `cash_refund_*` triggers, cash rounding and shift close summaries so `store_credit` is never counted as drawer cash; `/register-sessions/:id/summary` should list it as its own tender line.
- **Privacy:** phone/email are already optional on customers; balances are not exposed through public receipt shares (`/receipt-shares/redeem` snapshot stays free of customer identity and balances).
- **Migrations:** next free number after `0048_bundles_components.sql`; additive only, with rollback/backup notes in `docs/deployment.md`.
- **Plan limits:** note D1 row growth (two ledgers) in `docs/cpu-budget.md` / quota notes.

## Required tests (PR-A, real Worker + D1)
1. Replayed checkout with `store_credit` or points redemption returns the same receipt and debits once; changed payload with the same key is 409.
2. Concurrent spends of the last credit balance: exactly one succeeds.
3. Cross-tenant: cannot read, adjust or spend another organization's customer balance.
4. Refund to store credit is idempotent, respects the refund payment cap, and never changes drawer cash.
5. Loyalty earn/redeem/reverse round-trip returns balances to expected values, including partial returns and exchanges.
6. Tampering: modified `loyaltyRedeemPoints` or tender mix invalidates the `quoteToken`.
7. Offline/provisional replay cannot spend credit or points.

## PR-B work once the contract lands
Customer profile balances; "Redeem points" and "Pay with store credit" in `PayDialog` (online only, server quote shown); "Refund to store credit" in the return and exchange dialogs; balances on receipts; manager adjustment dialogs behind the override flow; Settings → Loyalty; credit-liability card in Reports; demo-service parity clearly badged as demo; worker e2e specs mirroring the PR-A tests above.

## Decisions (product owner, 2026-12-21)
1. **Tax treatment:** points redemption reduces the taxable base, the same as a line discount.
2. **Scope:** store credit and points balances are **organization-wide**, usable across all stores (no per-store balances).
3. **Returns destroy earned points:** a refund always removes the points that sale earned (`reverse_earn`), proportionally for partial returns. If the customer has already spent them and the balance cannot cover the reversal, the ledger reverses what is available (balance floors at 0, never negative) and records the shortfall in the row's `reason`. PR-A: confirm this clamp is acceptable, or propose an alternative before building.
4. **Expiry and cash-out: out of scope for v1** (delegated to PR-B's judgement). Credit and points do not expire and credit cannot be paid out as cash. Both can be added later as additive ledger kinds without changing existing rows.
5. **Gift cards:** excluded from this request; they need their own liability and fraud design.

## Remaining questions for PR-A
- Confirm the clamp-at-zero rule in decision 3 and how the shortfall is surfaced to managers (suggest a flag on the audit entry).
- Confirm org-wide balances do not need per-store breakdowns in `GET /reports/credit-liability` (suggest an optional `storeId` grouping by where credit was issued).

## PR-A response and calculation contract (21 December 2026)

The clamp at zero is acceptable for v1. Restore the points paid on the returned units first, then reverse the earned points against the available balance. Save any difference as an explicit positive `shortfallPoints` on the reversal and audit detail, including a zero-amount reversal if nothing is available. Flag the shortfall for manager review with the order and refund IDs. Do not carry it as debt or silently debit a future purchase. A replay returns the original result. Never recalculate a prior reversal from a newer balance.

The liability total is organization-wide. A store filter may show activity at that store (credits issued, adjustments and redemptions separately). It cannot represent the outstanding liability of the issuing store without allocation across stores. For example, a 100-unit credit issued at A and 60 spent at B leaves 40 outstanding across the business. Report 100 issued at A and 60 redeemed at B.

### Implemented calculations

- `calculateCustomerRewards` takes trusted server prices, an identified customer's balances, rule snapshot, credit amount and requested points. Allocate whole-point value across lines in proportion to the remaining gross price after existing discounts. Use largest remainder with variant ID as the tie breaker. Recompute each line's tax, then apply credit as a noncash tender. Cap redemption at whole points that fit. Reject a request below the minimum after capping.
- Earn once on the order using the currency scale. Exclude tax and credit and do not subtract the loyalty discount twice. Cash rounding applies later, only to the cash remainder. No provisional earn or spend. On authoritative cash replay, evaluate earning exactly once.
- Persist the allocated points and loyalty discount per order item. Use `calculateRewardReturn` with those snapshots and cumulative quantities so partial returns sum to the original point counts. Group each order item once per request. Compute all returned lines together before applying the zero floor.

### Worker integration still required

These functions perform no authorization or persistence. They are not a merchant feature flag. Keep live controls unavailable until all seven integration cases above pass.

1. Add scoped immutable ledgers, order-line allocations, rule snapshots, unique replay constraints, audit entries and conditional balance guards. Ensure concurrent returns cannot consume the same balance. A signed quote must bind the exact redemption, credit, tender mix, rule revision and customer. Validate the request hash before replaying a receipt.
2. Migration 0040 constrains refund payouts to the three current methods. A new credit destination requires a reviewed migration of the payout constraints and completion guards or a separate credit allocation table accounted for by those guards. A Worker enum change alone would fail. Preserve historical caps, drawer exclusions, reversal limits, immutability and exchange atomicity.
3. Gate settings, manual adjustments, activity reporting and receipt fields by permissions. Verify no public receipt includes balances. The existing Worker routes do not yet accept points or store credit.
