# WooCommerce 2.0 — staging and operations runbook

The implementation is in **PR #11**, branch `feat/pr-f-woocommerce-2`. It is not enabled in production merely by deploying Worker code. **Never apply remote migrations without a verified D1 backup and an approved maintenance plan.**

## Operating model

- Approved WooCommerce origin and encrypted Woo REST credentials are stored in the connection.
- Woo-owned data: product name, variant attributes, SKU, list/current price. Storefront-owned data: physical store stock balances and stock movement ledger.
- Woo products/variations with `manage_stock=false` are treated as **unmanaged**. Storefront does **not** activate Woo stock tracking or send stock PUTs unless the Woo variation is explicitly variation-managed. Parent-managed Woo stock remains a manual conflict/review case.
- First activation snapshots a `stock_cutover_at` timestamp. Older Woo orders (or orders without a verifiable created-at timestamp) are recorded as `not_mapped` with a review conflict, **never silently subtracted** from an already reconciled local stock baseline.
- Each Woo variation has its own mapping and is **pending** until reviewed. Parent-managed Woo stock cannot be auto-synced to separate local variations.
- The webhook is signed; valid deliveries enter a durable D1 inbox. The 15-minute Cron processes inbox, due jobs and absolute stock outbox. Queue hints are optional, not a persistence mechanism.
- Woo paid orders are **online order projections**, not register sales or payment-provider settlement attestations.
- D1 stores job/lease/retry/dead-letter information independent of Cloudflare Queue retention.

## Required infrastructure and secrets

**Cloudflare Worker:** configure `WOO_ENCRYPTION_KEY` as a base64-encoded 32-byte random AES key. Configure `WOO_EGRESS_GATEWAY_SECRET` as a strong 32+-character random HMAC secret and `WOO_EGRESS_GATEWAY_URL` as the fixed HTTPS gateway URL. Keep `WOO_EGRESS_TEST_MODE` **unset** in production. Egress code explicitly fails closed when the gateway is absent.

**Public-only egress gateway:** `apps/woo-egress/server.mjs` is a Node 24 application that listens only on `127.0.0.1:8788`. Run it as an unprivileged service on a hardened separate host (an existing Oracle VPS is an option) behind a verified HTTPS reverse proxy or tunnel. Restrict gateway ingress to the expected endpoint `POST /woo`; signed requests must include a current timestamp. Set the SAME `WOO_EGRESS_GATEWAY_SECRET` in the gateway's protected environment file.

The gateway validates the merchant origin and Woo REST route, resolves DNS, rejects private, metadata and reserved addresses, pins the checked public IP in the **actual TLS socket lookup**, retains the original hostname for TLS certificate/SNI verification, does not follow redirects, and bounds payloads/responses/timeouts. DNS preflight in the Worker by itself is **not sufficient** protection against rebinding.

Deploy egress with:
- A privileged operator-owned service file, `ProtectSystem=strict`, `NoNewPrivileges=true`, restricted filesystem and environment-file permissions, no root execution, and narrow network/firewall policy.
- A separately managed TLS certificate or Cloudflare Tunnel to a dedicated hostname; the local listener must not be bound on a public network interface.
- Explicit secret rotation, DNS/peer-IP denial telemetry, request budgets, health checks and an incident procedure.
- No API credentials or HMAC secrets in access logs, query strings, analytics, browser storage or support diagnostics.

**Production readiness caution:** this source-level gateway has Node SSRF tests, but has **not** been deployed and verified through a controlled production-equivalent TLS/egress path. Do not activate arbitrary merchant-domain synchronization until that validation is completed.

## Safe merchant setup

1. Save a Storefront connection with a Woo REST key having appropriate permissions. Connection is initially **paused**.
2. In the setup dialog, copy the webhook URL and once-only signing secret. Configure relevant Woo product/order webhooks with these values.
3. Select a fulfillment store, discover remote products and variations, and review every mapping against an actual local variant. Confirm variant-managed vs parent-managed stock policies.
4. Confirm Storefront is the physical-stock owner and validate sample SKU, tax, currency, and stock quantities.
5. Only activate after verifying egress, webhooks, credentials, mapping review, D1 quotas and baseline stock on staging.
6. Monitor the inbox/jobs/outbox, order stock effects and conflicts. Check provider remote inventory after local movements and outages.

The application must NOT silently activate any legacy connection. Migration stages older mappings as **pending**, and legacy already-applied orders must not be duplicated.

## Reconnect and credential rotation

Reconnecting a merchant WooCommerce store atomically pauses the previous integration and marks its old connection superseded. Old webhook endpoints then return not-found and cannot enqueue new work; any old outbox jobs are not processed. The new connection is paused until manual mapping approval and activation. Never run two live Woo connections against one Storefront tenant's physical stock.

To rotate a compromised/lost webhook signing secret:
1. Pause the active connection (new webhooks remain durably queued once they carry the correct signature).
2. Use **Rotate webhook secret** in the merchant integration workspace. Copy the once-only secret and endpoint.
3. Update WooCommerce → Settings → Advanced → Webhooks with that secret. The old signature is immediately invalid.
4. Send a signed Woo test notification, inspect the inbox, confirm HMAC validation and then resume synchronization.

The Woo REST consumer key/secret and the egress HMAC secret are separate from this webhook secret. Rotate them through their own infrastructure/change-management process, using a staging validation and a controlled connection replacement. Avoid revealing any secret in support logs.

## Retries, reconciliation and incidents

- Temporary 429/408/5xx/TLS errors schedule bounded exponential retry with jitter; dead letters stay in D1. Absolute stock PUTs can safely repeat after an uncertain response.
- Unsafe DNS/egress or remote authorization failures require quarantine/review, not unlimited retries.
- The operator may pause a connection, inspect due jobs and last errors, retry a pending retry, redrive a reviewed dead letter, resolve a mapping conflict, and trigger a reconciliation.
- A Woo cancellation/refund does not prove that physical goods returned. Restock must be verified and approved against the order line, and repeated reconciliation must never release the same unit twice.
- Gross physical deductions are cumulative even after restock and later Woo line-quantity increases. Never derive a cancellation's restock target from a mutable net balance or one-time peak.
- For suspect mapping changes, pause first. Mapping remap is rejected if any historical stock effects were recorded for that remote variation.
- Full provider outages and missed webhooks are recovered by scheduled page scans and durable job state; do not overwrite `woo_outbox` rows manually during an incident.

## Migration and rollback

Additive migrations `0016-0026` introduce mappings, inbox/outbox jobs, order-line stock effects, CAS, stock balance triggers, legacy review rows, first-activation historical order cutover, active-connection fencing, and monotonic gross physical deductions. Gross deductions (rather than peak net allocation) prevent repeated or over-approved returns when the same Woo line is re-opened and its quantity changes. The full test suite applies them against fresh D1; `tests/woo-migration-smoke.mjs` rehearses an **existing Woo 1.x connection and an already-applied online order** in a separate disposable local D1.

Before remote upgrade:
- Export/verify a consistent production D1 snapshot and preserve encrypted Woo connection config and matching AES encryption key. Test restoration on staging.
- Confirm all old online orders with `stock_state=applied` remain immutable during backfill; new reconciler explicitly blocks their re-deduction until reviewed.
- Test migrations against a populated copy, confirm query plans, worker CPU and D1 write quotas.
- Deploy matching Worker/API/frontend code together. Keep Woo sync paused while verifying.
- A failed rollout means pause, preserve queue and audits, restore a **tested pre-migration snapshot** or apply a reviewed forward repair. Never assume D1 can reverse an `ALTER TABLE` automatically.

## Unfinished release gates

- Deployed signed gateway with connection-time DNS-rebind and reserved-IP tests (not merely local Node unit tests).
- Real Woo staging credentials and webhooks, product variation restructuring, parent-managed stock and multi-store fulfillment tests.
- Production D1 quota/load and email/account boundary verification; backup/restore rehearsal.
- Tax-class mapping and Woo currency confirmation per shop (no silent conversion).
- Merchant pilot and explicit approval to activate live two-way stock.
