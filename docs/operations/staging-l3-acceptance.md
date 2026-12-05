# PR-L3 — Staging activation and operational acceptance

## Verified baseline, 2026-12-05

Main 3273394: both CI gates passed. Deployment run 47488612632 failed the schema gate. A direct read-only D1 audit of the configured staging database returned migration history 0001–0028 and all 17 L1 flags zero. This is point-in-time data readiness only, not a maintenance lock. Nine migrations remain (0029–0037). Cloudflare account inspection found no existing Storefront backup bucket. Created dedicated Standard R2 bucket `storefront-staging-backups` and verified managed public access disabled and zero custom domains. No export has been uploaded. Workflows now verify that exact dedicated private destination before export and again before upload. The scheduled backup and ledger jobs have been skipped. No remote schema, backup or finance writes are claimed.

## Ordered operator gates

1. Merge only after CI. Pin exact main SHA. Run L1 again; any nonzero flag or malformed response blocks.
2. Configure staging-db-change reviewer protection, D1_CHANGE_CONTROL_ENABLED, `STAGING_D1_BACKUP_R2_BUCKET=storefront-staging-backups` and scoped credentials (including R2 domain-settings read access). Verify R2 public access is disabled and retention policy approved. Do not expose SQL exports.
3. Enforce maintenance externally (including Worker cron and all Woo writers), close shifts, drain in-flight requests. The attestation is not an automated lock. Keep maintenance until the exact new release passes health checks; permit authorized probe access separately.
4. Run Staging D1 migration with approved ticket, exact SHA, APPLY_STAGING_D1_AFTER_BACKUP and STAGING_TRAFFIC_PAUSED. Full populated restore rehearsal verifies historical financial, stock and catalog rows, WAC seed and scan registry; private R2 readback must match. The workflow repeats preflight and compares exact migration plans after backup, captures bookmark, applies approved migrations, verifies schema and post-migration invariants. Stop on failure; never auto-restore live D1.
5. Rerun Deploy staging on same main SHA; API meta exposes RELEASE_SHA, bounded health checks reject stale versions. Run Staging acceptance health with exact SHA. p95/p99 measured are read-only probe latency, not checkout throughput.
6. Configure the preprovisioned marked STAGING SYNTHETIC tenant/register, reviewer-gated staging-synthetic secrets and opt-in variable. Financial mode validates exact release, tenant and store before writes. Exercises alias lookup, COGS, cash sale/replay, cash movement, refund/replay, restock/valuation and close/replay. Inspect any interrupted shift before rerun; no blind retry.
7. Enable and verify ledger monitor and scheduled backup only in approved windows. Observe at least 24 hours, including a forced alert. A disposable remote D1 restore drill, hardware sample print/scan, concurrent real checkout load, full merchant journey including split tenders, procurement, transfers, offline and Woo are separate acceptance evidence. Do not mark production ready without these.

## Recovery boundaries

Local restore elapsed time is not remote RTO/RPO. D1 Time Travel bookmark is an independent recovery path, not a substitute for private backups. Do not use production data for synthetic writes; no live payment settlement is exercised. Keep productionReady false until separately approved.

Local CI additionally rehearses the populated 0028–0037 upgrade and checks that deleting a primary registry row fails the post-migration gate. Synthetic acceptance checks for a prior open shift before the first catalog write.
