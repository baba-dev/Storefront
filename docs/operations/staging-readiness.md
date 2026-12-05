# PR-I — Staging release and operations runbook

**Status:** operational guardrails and automation, not proof of a successful remote restore, load test or merchant certification. This PR deliberately makes routine code deploys **read-only against D1 schema**. Never run remote D1 Time Travel restore on a live database during a test.

## Mandatory operator configuration (GitHub / Cloudflare)

Create and configure these distinct GitHub **Environments**, with required reviewers, branch restrictions to `main`, and least-privilege access. Environment creation alone is NOT equivalent to a reviewer gate: verify required-reviewer rules in GitHub before allowing any remote financial changes.

| Environment | Intended use | Permissions and settings |
| --- | --- | --- |
| `staging` | Routine Worker deploys, read-only D1 monitor, scheduled D1 backups | Existing Cloudflare deploy token and account ID. Repo/environment variable `STAGING_D1_BACKUP_R2_BUCKET` for private bucket; choose retention/lifecycle per privacy policy |
| `staging-db-change` | Explicit manual staging schema migrations only | Required reviewers; branches restricted to main. `D1_CHANGE_CONTROL_ENABLED=enabled` variable, `STAGING_D1_BACKUP_R2_BUCKET`, Cloudflare token/account ID with D1 and private R2 access |
| `staging-synthetic` | Manual, tagged test-tenant financial operations | Required reviewers; `STAGING_FINANCIAL_PROBES_ENABLED=enabled`; `STAGING_PROBE_EMAIL` and `STAGING_PROBE_PASSWORD_KEY` secrets, `STAGING_PROBE_ORGANIZATION_ID` and `STAGING_PROBE_REGISTER_ID` variables |

Also set repository variable `STAGING_D1_MONITOR_ENABLED=enabled` **only after** the D1 aggregate query has been reviewed and budgeted; the health-only monitor runs without it.

Cloudflare's D1 SQL export **blocks other database requests while it runs**. The optional scheduled export job is disabled until the staging environment/repository variable `STAGING_D1_EXPORT_WINDOW_ACK=enabled` is deliberately set for an operator-controlled low-traffic window, and refuses to run if any register session is open. A zero-open-shifts check is not a full write lock; also enforce a Cloudflare Access/WAF maintenance rule and pause background writers. D1 Time Travel provides automatic point-in-time recovery within the plan retention window, but it does not replace independent backups.

Create a **private, unexposed R2 bucket** exclusively for D1 backups. Deny public access, require least privilege, choose retention/lifecycle and backup export security policy, and keep Cloudflare secrets out of logs. This workflow no longer uploads raw SQL as a short-lived Actions artifact. Restore evidence and hashes alone may be attached to workflow runs.

## PR-L1: preflight before migration

The read-only, pinned-main-SHA **Staging L1 preflight** workflow is documented in
[staging-l1-preflight.md](staging-l1-preflight.md). It evaluates 17 no-PII
aggregate checks on the live staging D1 database: 0034 catalog uniqueness,
0035 tracking invariants, 0037 scan-code uniqueness, 0032 WAC backfill safety, 0031 transfer uniqueness,
stock/ledger tenant scope, refunds, Woo sync integrity and register closure.
A **NO_GO** or **REVIEW_REQUIRED** response fails the preflight without database
writes. The protected staging migration workflow also runs L1 after its
closed-shift gate and **before remote export** or schema changes. The local CI
fixture suite is not evidence the remote staging data has passed.

As of the December 1, 2026 staging deployment, eight migrations (0029–0036)
were still pending. Re-run the read-only L1 action on the exact current main
SHA and archive the sanitized report before scheduling L2 and L3.

## I1: migration deployment safety

1. Code merges to `main` trigger `Deploy staging (pos.bababuilds.com)`, which typechecks, runs tests, builds assets, and **checks** that all checked-in D1 migrations have already been applied. This workflow has **no `d1 migrations apply` command**.
2. If code introduces migrations, the staging code deploy intentionally fails closed on a pending schema. This is expected; do not bypass schema checks or publish incompatible Worker code.
3. Operator reviews new migration SQL, confirms staging preconditions, documents an incident/change reference, and obtains staging-db-change environment approval.
4. Enforce staging maintenance in Cloudflare Access/WAF or equivalent, stop all synthetic probes and cashier writes, and close all register sessions. Invoke **Staging D1 migration (manual, backup and restore gated)** from exactly `main`, provide the full current SHA, `APPLY_STAGING_D1_AFTER_BACKUP` and the separate **`STAGING_TRAFFIC_PAUSED`** attestation. Its environment variable `D1_CHANGE_CONTROL_ENABLED` must be `enabled`. The workflow also queries D1 and rejects any open register session.
5. The workflow first checks that no register sessions remain open, then reads remote `d1_migrations` history, verifies it is an exact prefix of checked-in files, and hashes every pending SQL file. Unexpected or rewritten migration history fails. Then it exports the live staging D1 database.
6. The exported SQL is **restored into a disposable local SQLite** database and checked for all required financial tables, `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, and unchanged core financial row counts after applying pending migrations on the copy.
7. A second remote quiescence check and current-main-SHA check run just before schema mutation. Immediately before changing D1, capture its Time Travel bookmark and record the bookmark in the reviewed Actions run summary. Cloudflare's built-in Time Travel retention is **7 days on Workers Free and 30 days on Workers Paid**; it is a recovery aid, not a substitute for private R2 exports. Before any remote schema write, the SQL export is uploaded to a private R2 object, downloaded into a different local file, and byte-compared. A missing bucket, wrong permissions, failed import or checksum mismatch blocks the remote migration.
8. Only after all checks does Wrangler apply pending migrations to the remote **staging** D1 database. The workflow re-reads `d1_migrations` and verifies there are no missing migrations.
9. Remove the staging maintenance/Access block only after migrations are verified, rerun `Deploy staging` from the same main SHA and verify health + API compatibility. Preserve restore evidence and the R2 backup object ID in the change record.

**Recovery:** stop staging traffic or suspend sales first; capture exact failed migration and D1 bookmark and preserve live D1 and application logs. Do not blindly replay irreversible SQL. Restore exports into a **new isolated database** for comparison. A full remote Time Travel restore is destructive and must require a second, separate approval/incident plan; it is intentionally not automated in PR-I. Prefer a reviewed forward repair when data changed after the backup. Never point production bindings at a staging/restore database.

### Schema consistency and limits

Wrangler tracks applied migration names in `d1_migrations`; the PR-I plan captures local file SHA-256 for every pending file and fails on unexpected names or a non-prefix history. It cannot cryptographically reconstruct the bytes of a migration already applied historically: that requires external signed migration provenance. Treat edits to historical SQL as a security-sensitive review and do not amend applied migrations.

This local SQLite restore **does not prove a full D1 Time Travel restore** or an application-level replica cutover. A real remote **disposable D1 restore drill** and its measured RTO/RPO remain mandatory before a live launch. Larger D1 SQL exports may need an alternate import process; if the restore cannot be replayed, migration blocks instead of downgrading the check.

## I2: observability and acceptance

**Scheduled staging operations monitor:** every 30 minutes, run read-only health and bounded p95 latency checks against the pinned `https://pos.bababuilds.com` origin. Any unexpected environment/merchant metadata or loss of D1 connectivity fails. A deduplicated GitHub issue is opened for an unhealthy probe. Configure repository notification settings and an on-call owner so issues create real alerts.

**Optional D1 aggregate monitor:** enabled only by `STAGING_D1_MONITOR_ENABLED=enabled`. Uses Cloudflare credentials to read a bounded sample of the 50 most recently closed sessions. Alarm when close audit count is not 1, when a closing cash snapshot no longer matches ledger totals, or when Woo inbox/jobs/outbox have dead letters. No customer IDs, names, order contents, credentials or raw financial rows are logged. The last-50 sample is not complete accounting; add daily full reconciliation before production release.

**Read-only load probe:** the monitor performs 12 requests with concurrency 3 and p95 threshold 5000 ms. The manual acceptance workflow runs 30 requests with concurrency 4. Requests are GET-only and capped; this is a low-risk latency baseline, **not** a full peak-hour checkout load test. Workers Paid/D1 capacity, concurrency and a realistic paid-plan load test are still a production release requirement.

**Manual synthetic money acceptance:** Run `Staging acceptance` in `financial` mode with the exact current main SHA, the literal `EXPLICIT_SYNTHETIC_STAGING_CASH_ONLY`, and approval through `staging-synthetic`. The script logs into a pre-existing email-verified test-only organization, validates the configured ID and checks both the organization and store names begin `STAGING SYNTHETIC ` and the currency is INR before its first commerce write. It then issues one fake-stock cash sale, original-reference retries, one modest cash-in, one cash refund, exactly-once shift close, server reconciliation, close-audit count and itemized movement ledger. Transactions are append-only and **persist in the test tenant**. Failed runs may leave an open shift; reconcile manually before rerunning. Never register real payment cards or use real merchant accounts. The test is never scheduled.

## Exit criteria and unresolved release gates

- All PR-I unit/negative tests, application CI and existing 13-suite real Worker matrix pass on the exact final PR head.
- No automatic remote schema mutation remains in the ordinary deploy workflow.
- Backup workflow demonstrably restores a populated export in a disposable database, and remote R2 read-back SHA matches the exported bytes.
- All manual environments, protected reviewers, credentials, dedicated staging tenant and alert ownership are configured **outside** Git.
- A manually approved remote migration drill, a disposable remote D1 restore drill, and authorized synthetic money acceptance pass against staging. All maintenance workflows recheck current `main` SHA and prohibit active shifts; operator must enforce staging traffic quiescence independently.
- Measure p95/p99 checkout latency and Worker CPU/D1 write budgets under real register concurrency and realistic quotas (prefer Workers Paid). Observe 24h+ of staging monitoring, including a forced alert.
- Production payments, paid subscriptions and arbitrary WooCommerce egress remain separately gated; cash/card/UPI attestation is not payment-provider verification.

**No production D1/Worker, real merchant payment, or unattended remote schema mutation is authorized by this PR.**
