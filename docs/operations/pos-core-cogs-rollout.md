# PR #21 — POS Core, Fiscal Receipts, ESC/POS and Moving WAC / COGS rollout

**Release status:** source-code review and automated Worker/D1 tests are necessary, **not sufficient** for a production merchant. This PR adds D1 migrations `0029`–`0032`, new financial ledger columns/triggers and manual-attested payments. Do not silently migrate a live staging or production D1 database.

## Required staging change control (PR-I)

1. Stop cashier traffic, WooCommerce synchronization, scheduled integration jobs and synthetic financial probes using an enforced staging maintenance rule. Ensure all register sessions are closed and record the final reconciliation.
2. Review `0029_pos_core_settings.sql`, `0030_split_tender_receipt_numbers.sql`, `0031_transfer_lines.sql`, `0032_cogs_valuation.sql` and the exact deployed Worker commit. **No old applied migration file may be changed.**
3. Run the **manually approved** `Staging D1 migration (manual, backup and restore gated)` workflow from current main, providing the exact SHA, change ticket and two confirmation phrases. This checks migrations, closes, exports D1, restores a populated copy, stores the encrypted/private R2 backup with a read-back checksum, captures a Time Travel bookmark and applies the schema only after all gates pass. See [staging-readiness.md](staging-readiness.md).
4. Rerun `Deploy staging` only **after** all four migrations are applied and verified, then remove maintenance once API, SPA, Worker cron bindings and health probes are validated. An automatic code deploy from main is supposed to **fail closed with four pending D1 migrations** until this step; never bypass the guard to make CI green.
5. A revert to the previous SPA/Worker **does not reverse** the new SQLite columns, valuation backfill or triggers. Handle failed migration using the reviewed forward repair or separately approved restore plan.

## Financial invariants and regression acceptance

- All sale amounts, payment splits, discounts, tax and cost snapshots must be computed on the server using integer minor units. Card and UPI remain **cashier attested only**, not provider-verified.
- A transaction that changes moving-average cost between read and write must fail atomically with `WAC_COST_STALE` (HTTP 409). No partial order, refund, stock adjustment or checkout-key receipt may commit. The cashier should refresh the stock/cost view and retry the **original idempotency reference** after verifying no previous sale was accepted. Never automatically create a second sale/reference for an uncertain outcome.
- Existing stock with an authoritative zero-valued cost pool **must not** inherit an unrelated new variant catalog cost and manufacture COGS. Require an authorized stock revaluation or receipted inventory purchase before such cost is recognized.
- The final cent of a cost pool must be conserved: for example, two units costing 50 and 51 minor units must recognize aggregate 101 minor units of COGS when both are sold. Additional regression tests cover concurrent sales and revaluation.
- Revaluation requires inventory and pricing permissions, an explicit reason and an immutable audit entry. Cashiers must not see cost, valuation or margin through list/detail/report routes.
- Landed shipping/other costs must reconcile across partial purchase receipts; verify by-value and by-quantity allocations, duplicate receipt keys, transfers with mixed variants, returns with and without physical restock, and WooCommerce stock-effect retries.
- Fiscal receipt numbers are store-scoped, time-zone-aware and allocated inside the D1 transaction. Verify daylight-saving and fiscal-year transitions; numbering alone is **not** legal fiscalization or tax-invoice certification in every jurisdiction.
- Cashier discounts, refunds and No Sale drawer openings require a distinct single-use manager approval. Retries of a **committed** operation must return its original response without re-consuming a token or causing an additional movement. Tokens must remain organization/action/shift scoped and expire promptly.
- Shift reconciliation must include cash split-tender portions, drawer movements, refunded cash, change tendered and closing-count variance; an open session must not be migrated during maintenance.

## Hardware and browser acceptance

- Test receipts using the actual 58 mm and 80 mm printer models, their characters-per-line limits, text height/width bits, serial settings, USB bulk endpoints, cutter and optional cash drawer pin. Verify that ESC/POS receipt output cannot print a fake paid receipt for offline provisional or unverified sales.
- WebUSB/WebSerial require compatible secure-context Chromium browsers and browser-mediated device permissions. Physical test is mandatory; CI cannot verify electrical timings, device sharing or drivers. A4/browser printing remains a fallback.
- The thermal ASCII encoder currently replaces non-ASCII writing with question marks. Use browser print/locale-specific receipt rendering for Arabic, Hindi and other scripts until a real font/code-page or raster-print pipeline is built.
- Never kick the physical drawer before the audited server grant. For cashiers, require a manager token for No Sale openings and reject a second use. A disconnected printer or a failed kick does not mean the sale or audit was rolled back; show the appropriate operational error.

## Merchant pilot and remaining production gates

- Verify actual staging D1 export/import, maintenance enforcement, R2 lifecycle, Cloudflare metrics and 24-hour alert delivery; stage synthetic tenant test against real deployed Worker.
- Confirm receipt content, tax IDs, legal fiscal year, rounding rules, statutory invoices and GST/VAT requirements **for each pilot jurisdiction** with local accounting advice.
- Test race conditions across multiple real registers and Woo integrations, realistic peak-hour checkout latency/CPU, D1 reads/writes quotas and paid Worker capacity.
- Review customer data minimization, audit-log retention, printer/browser access, staff PIN brute-force protections and emergency admin credential recovery.
- Conduct at least one fully reconciled pilot shift, with actual beginning cash, split tenders, refunds, bank drops and Z-report count sign-off.

**Do not claim production merchant certification, provider-verified card/UPI, or fiscal-compliant receipts solely from a green PR.**
