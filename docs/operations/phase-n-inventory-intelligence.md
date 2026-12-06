# Phase N — Retail inventory intelligence

Phase N extends the existing tenant-scoped stock ledger. It does not introduce warehouse locations, pick/pack/ship workflows, vendor accounting, or ERP planning.

## N1 count controls

- Draft counts snapshot the opening quantity and version but hide them from counters.
- Cycle counts contain an explicit item set; full counts contain all active stock-tracked variants in one store.
- Every line must be counted before submission.
- Submission does not change inventory.
- Only an owner or manager may approve or reject a submitted count.
- Approval verifies the opening quantity and version for every line in the same D1 batch, including zero-discrepancy lines. Any intervening stock or valuation change requires rejecting and reopening the count. A movement trigger rejects raced or fabricated deltas.
- All approved deltas are ordinary immutable stock movements linked to the count. Moving-WAC guards still apply, and the whole batch rolls back on any stale valuation.
- Approved counts are idempotent. Repeating approval returns the existing result without another movement.

## Rollout gate

Apply `0042_inventory_counts.sql` only through the protected migration workflow. Verify a draft, submitted, rejected, approved, zero-discrepancy, negative-discrepancy, and concurrent-stock-change count on staging before activation.

## N2 reorder guidance

- Reorder policy is store/variant scoped and keeps the existing low-stock threshold aligned.
- The suggested quantity is `max(policy target, reorder point + lead-time demand + safety stock) - on hand - open PO quantity`.
- Velocity uses completed/returned order line quantities from the previous 30 days. It is a retail hint, not a forecast or ERP demand plan.
- Low-stock alerts are in-app, permission-scoped, and can be snoozed for up to 30 days.
- No purchase order is created, approved, sent, or paid automatically. CSV export is deliberately review-first.
