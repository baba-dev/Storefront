# PR-L1 — Staging D1 read-only preflight and migration readiness

**Scope:** schema and financial-ledger readiness audit only. No remote D1 migration,
R2 backup, Time Travel restore, merchant record mutation, or Worker deployment
is performed by the L1 workflow. Passing local CI does NOT prove live D1 readiness.

## Verified release baseline (2026-12-01)

- Main before PR-L1: `5c44b146fed73b7c73f550dbeb03729834fe6e89`.
- [Staging deployment run #46625445196](https://github.com/baba-dev/Storefront/actions/runs/46625445196):
  build/typecheck/test passed, deployment refused by its read-only schema check.
- **Eight unapplied D1 migrations:** `0029` through `0036`.
- Merchant records were **not** read by that deployment run. The current
  release remains NO-GO until this workflow audits real staging and the
  separate L2/L3 change-control and restore gates pass.

## Running the read-only L1 audit

1. GitHub → **Actions → Staging L1 preflight (read-only; no database mutations)**.
2. Select **Run workflow** on branch `main`. Supply the **current full 40-character
   main SHA** as `expected_main_sha`, not an older commit.
3. Ensure the `staging` environment can read D1 with the existing
   `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets.
   No database write permission is required by the SQL audit. Never put
   credentials in workflow inputs.
4. The workflow refuses non-main or stale SHAs. It verifies remote
   `d1_migrations` is an exact prefix of the reviewed migration history,
   requires the migration `0028` schema or newer, then executes 17 fixed
   **read-only, 0/1 aggregate** D1 checks.
5. Read the Actions job summary and sanitized
   `staging-l1-read-only-evidence` artifact. Only check statuses, reviewed
   labels, pending migration file names and SHA-256 file hashes are published.
   No raw D1 JSON, merchant identifiers, customer names, SKU values,
   row counts, refund amounts or database exports are uploaded.
6. Any failed, missing, multirow, malformed or non-binary D1 response **fails
   closed**. No automatic fixes are attempted.

## Audit matrix

| Check | Severity | Investigates |
| --- | --- | --- |
| open_registers | blocker | Open shifts or an unsafe maintenance window |
| scan_code_conflicts | blocker | Cross-variant canonical SKU/barcode collisions (0037 registry) |
| duplicate_skus | blocker | Conflicts with migration 0034 normalized SKU uniqueness |
| duplicate_categories | blocker | Conflicts with 0034 normalized category uniqueness |
| transfer_movement_duplicates | blocker | Conflicts with 0031 transfer movement index |
| untracked_on_hand | blocker | Nonzero untracked stock rejected by 0035 |
| valuation_seed_overflow | blocker | Negative or unsafe pre-0032 WAC seed inputs |
| inventory_scope | blocker | Cross-tenant/missing stock balance references |
| movement_scope | blocker | Cross-tenant/missing movement references |
| stock_ledger_mismatch | blocker | Movement ledger does not equal current on-hand stock |
| refund_scope | blocker | Refund order belongs to a different tenant |
| refund_total_excess | blocker | Aggregate refunds exceed original order amount |
| woo_multi_active | blocker | Multiple active Woo stock writers for one merchant |
| woo_mapping_scope | review | Broken approved Woo mapping, store or connection scope |
| woo_dead_letters | review | Unresolved Woo dead letters, failed jobs or inbox |
| register_close_audit | review | Legacy missing/duplicate close audit events |
| register_cash_snapshot | review | Closed shift cash variance disagrees with snapshots |

**Why valuation is a gate:** migration `0032` backfills weighted-average
inventory cost using current item costs and stock quantities. L1 rejects
unsafe inputs and corrupted movement quantities. L2 must separately verify
populated restored data after the complete migration rehearsal.

## Decision criteria

- **NO_GO:** any blocker check fails, migration history diverges, old schema
  is unsupported, or remote results fail validation.
- **REVIEW_REQUIRED:** blocker checks clean, but at least one Woo or historical
  shift-audit anomaly exists. The workflow still fails to request human action.
- **DATA_PREFLIGHT_CLEAN:** all 17 checks pass. This is only **data readiness**;
  it does not certify private R2 backups, restore success, live throughput,
  production merchant money integrity, or release approval.

Do not rewrite existing migrations, clear journals, invent missing cash audit
events or silently merge catalog SKUs to force a green report. Merchant-approved
corrections need a documented separate procedure and fresh audit.

## Snapshot boundary and next gates

A read-only audit is **not** a transaction-wide writer lock and can become stale
if sales or stock receipts continue. L3 repeats the same L1 checks after the
operator enforces Cloudflare maintenance/WAF, pauses cashiers and background
Woo jobs, and closes all shifts. The protected migration job rechecks main
and schema history immediately before its D1 write step.

After clean L1 and approved change ticket:

- **L2:** private R2 backup with byte-identical readback; populated disposable
  database restore with integrity/foreign-key checks, exact original financial
  row hash comparison and post-migration valuation verification.
- **L3:** only the existing manually approved
  **Staging D1 migration (manual, backup and restore gated)** workflow, with
  `staging-db-change` reviewers and the full current main SHA plus
  `APPLY_STAGING_D1_AFTER_BACKUP` and `STAGING_TRAFFIC_PAUSED` attestations.
- **L4:** rerun staging Worker deploy from the same SHA and run supervised
  merchant/synthetic financial acceptance. No production release is implied.

**Until the manually dispatched read-only L1 workflow succeeds against
remote staging, the live-data audit result is UNKNOWN / NO-GO.**
