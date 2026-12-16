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

## N3 bulk catalog editor

- Bulk edits accept at most 500 variants and require catalog price permission.
- Percentage and exact price/cost changes use integer minor units; no browser-provided resulting amount is trusted.
- The server returns a row-by-row preview with catalog versions. Commit is idempotent and all-or-nothing.
- A concurrent item edit invalidates the preview through `CATALOG_BULK_STALE`; no partial catalog update is committed.
- Category and active/archive changes are catalog concerns only. Stock, prior sale snapshots, WAC balances and accounting history are untouched.

## N4 serial, IMEI and warranty

- Serial/IMEI registration is store and variant scoped and cannot exceed physical stock on hand.
- IMEI values require a valid 15-digit Luhn check digit; normalized identifiers are tenant-unique.
- Registering the first exact unit enables serial tracking for that variant. A serial-tracked item can only enter the cart through an exact serial/IMEI scan.
- Checkout requires exactly one available identifier per sold unit. The order-line link, stock movement, sale and identifier state transition commit atomically.
- Warranty duration is snapshotted into the immutable order-item serial link at sale time. Later policy edits do not rewrite prior warranties.
- Serial tracking cannot be disabled while non-retired records exist. A sold identifier cannot be manually returned to stock; it must use the audited order-return path.

## N5 batch, expiry and FEFO

- Batch quantities identify existing store stock and cannot exceed the server ledger's on-hand quantity.
- Serial and batch tracking are mutually exclusive for a variant. Batch tracking is never inferred from a barcode at checkout.
- Checkout allocates active, non-expired batches by expiry date, then receipt time; no-expiry batches are used last.
- Batch allocation, decrement, order snapshot, stock movement and sale commit in the same D1 transaction. A concurrent change rolls the entire sale back.
- Quarantined and expired batches remain visible for action but are excluded from sale availability.
- Returns are attributed to the original sale batches. Restock restores those batches; damaged returns preserve the return audit without increasing available batch stock.

## N8 — Consolidated inventory workspace

Ordinary stock, reorder suggestions, valuation (permission-gated), count, movements and transfers remain the primary workflows. Specialized serial, batch, weighted and bundle tools are grouped under Product tracking. No ERP accounting or warehouse features are introduced.

## Integrated migration order

Existing Phase M migrations 0038–0041 are immutable. Phase N appends 0042 counts, 0043 reorder, 0044 bulk catalog, 0045 serials, 0046 batches, 0047 weighted products and 0048 bundles. Apply remote D1 migrations only through protected deployment gates. Do not mark a release accepted until every stacked PR and main pass both CI and the real Worker browser regression gate, including Phase M exchanges and refund payouts.
