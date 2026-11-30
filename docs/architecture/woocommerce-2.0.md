# PR-F / WooCommerce 2.0 — delivery and security blueprint

Status: **specification only** — no integration code or production rollout authorized.
Base: merged PR #10, commit \`cd993c6dd48c8179b0f097295a417041970801a9\`.
Target: first implementation PR following the existing GitHub PR #10. The GitHub number is assigned on creation; this project is named **PR-F: WooCommerce 2.0**.

## 1. Outcome and non-negotiable invariants

Implement durable two-way operations for WooCommerce with Woo-owned catalog fields and Storefront-owned **physical stock**, without order, variation, or stock movement duplication.

1. A Woo order is not a POS register sale and cannot generate cashier payment evidence. Keep it in the \`online_orders\` ledger. Never infer gateway payment verification from Woo status alone.
2. Key every remote identity by **organization + connection + remote ID**. Remote variation IDs refer to the specific local variant, not the first variant of the parent product.
3. Each paid Woo order line applies at most one unit of net stock effect to its configured local fulfillment store. Updated/cancelled/partially refunded orders transition toward the *desired cumulative applied quantity*. A retry can reconcile, not double-apply.
4. No stock change for unmapped, ambiguous, unverified, missing-fulfillment, invalid-currency, or invalid-order-state input; persist a reviewable conflict. Do not silently choose a variant by SKU if more than one match exists.
5. External PUTs are absolute *desired stock quantity* (with locally versioned intent), not decrement operations. A lost HTTP response must be safely retryable.
6. Webhook 2xx means a verified payload is durably accepted to D1, **not** processed. Failed D1 writes must return a retryable non-2xx.
7. Queue messages are accelerators. D1 is the durable work ledger; a dropped or expired queue message is recovered by the scheduled sweeper.
8. All outbound WooCommerce requests must use a validated merchant origin, fixed REST paths, strict HTTPS, no redirects, and destination-network enforcement. A DNS lookup before \`fetch()\` alone is **not** adequate against rebinding.
9. Every inventory/mapping/fulfillment/connection transition is auditable and tenant scoped. A paused or quarantined connection must not process new writes.

## 2. Existing mainline audit

Current \`apps/api/src/woocommerce.ts\` provides:
- AES-GCM-encrypted Woo API keys and webhook secret; HTTPS hostname syntax validation.
- Simple-product page import only. Variable products are deliberately skipped. No variation-level mapping.
- HMAC-authenticated webhook receipt into \`sync_inbox\`, but no inbox worker. There is no automatic projection to products or orders.
- Manual \`sync-orders\` with \`UNIQUE(connection_id,external_order_id)\`; paid-order stock mapping joins a parent product and takes its first local variant. Existing orders only update \`status\`, without reconciling cancellation, new lines, or partial refunds.
- Manual \`push-stock\` to parent products; no durable queue, no outbox processing or scheduled retries.
- \`sync_outbox\` exists as a rudimentary table, without due time, lease, connection, dead-letter semantics, or a sender.
- \`safeUrl\` checks hostname spelling and \`redirect:'error'\` for most calls, but does not enforce that the final resolved network address remains public when DNS answers change.
- Organization currency is used to parse Woo product prices, and Woo order currency may differ. Currency mismatch requires an explicit policy, not a silent conversion.
- The catalog and register still use Server-owned tax snapshots from PR-E; Woo imported tax classes/rates need deliberate translation, not guesses.

Existing relevant schema: migrations \`0001\`, \`0002\`, \`0009\` and \`0013-0015\`; code \`apps/api/src/catalog.ts\`, \`sales.ts\`, \`types.ts\`, \`woocommerce.ts\`; \`apps/web/src/features/merchant/Integrations.tsx\`; contract and CI suites.

## 3. Proposed architecture

\`\`\`text
WooCommerce webhooks ──[HMAC/size/tenant]──> API ──D1 INBOX──> Queue hint
       ^                                            │              │
       │                                            └── Cron sweep ─┘
       │                                                    ↓
       │                                      leased reconcile/ingest job
       │                                                    ↓
       │                                        Woo canonical GET
       │                                                    ↓
       │                             mapping + revision + conflict guards
       │                                                    ↓
       ├──── verified public HTTPS egress ◄───── D1 OUTBOX ◄── stock version
       │                                            ↑             ▲
       └──── remote absolute stock PUT ────────────┘        stock ledger
                                                            ▲
                                             D1 online order effects
\`\`\`

Use the existing Worker for HTTP routing. Introduce a small reusable processing module and \`scheduled()\` / \`queue()\` handlers through a compatible Worker entrypoint, or a dedicated consumer Worker via service binding if that avoids interfering with SPA routing. Keep all mutations in D1 transactions/batches. The consumer handles **one connection and a bounded page/batch per invocation**.

**Cloudflare deployment:** Queues is available on the Free plan (as of February 2026), currently with 10,000 included standard operations/day and 24-hour retention; D1 is the authoritative persistent ledger. Free Workers have tight per-invocation CPU limits, so use small batches and instrument/guard quotas. Do not assume the entire integration is costless at production scale.

## 4. Additive data model: proposed migrations

Do **not** rewrite migrations \`0001-0015\`. Plan three auditable forward-only D1 migrations.

### 0016_woo_connections_and_mapping.sql

- \`woo_connection_settings\` scoped to \`(organization_id, connection_id)\`: state \`connecting|active|paused|degraded|quarantined\`, approved canonical origin and origin fingerprint, configured \`default_fulfillment_store_id\`, field ownership JSON, sync mode, webhook ID/secret version, configured sync cadence, credentials rotation metadata.
- \`woo_product_links\` keyed by \`(connection_id, woo_product_id)\`: local product ID, remote type, status, remote modified timestamp, content fingerprint, mapping status \`pending|approved|conflict|archived\`.
- \`woo_variation_links\` keyed by \`(connection_id, woo_product_id, woo_variation_id)\`, unique local variant per live mapping. Record attribute signature, SKU, inventory/price ownership, remote revision, and tombstone state. Map simple products as their own *explicit* simple-variant link, never through \`LIMIT 1\`.
- \`woo_fulfillment_rules\`: default store per connection, optional product/variation overrides, effective store ID snapshot per online order line, policy version and actor/audit.
- \`woo_mapping_conflicts\`: source object, reason code, local/remote snapshots (redacted), recommended operator action, resolution state, chosen target, last evaluation; unique active conflict per remote object/reason.
- Where useful, migrate \`external_mappings\` to the richer structures through a one-time backfill and explicit collision validation; retain compatibility reads until proven safe.

### 0017_woo_inbox_outbox_jobs.sql

- Expand \`sync_inbox\` with organization ID, topic, delivery ID, payload SHA-256, remote object/revision, state \`pending|leased|processed|retry|dead\`, attempts, next_attempt_at, lease owner/until, last error code, dead reason, processed_at; unique delivery identity \`(connection_id,delivery_id)\` when available, deterministic bounded fallback hash when absent.
- Introduce \`woo_jobs\` (or similarly indexed generic jobs) with kind \`fetch_product|fetch_variations|fetch_order|reconcile_page|push_stock|backfill\`, deterministic dedupe key, priority, due time, lease fencing token, attempts and state; unique dedupe key scoped to connection.
- Expand \`sync_outbox\` or add \`woo_outbox\`: connection, source local variant ID, local stock balance version, remote product/variation target, desired absolute stock quantity, hash, state, attempts, next-attempt, lease and last response fingerprint. **Keep an immutable event/attempt history.**
- \`woo_dead_letters\` for permanently failed or operator-blocked jobs with a reason, first/last failures, redacted diagnostics, operator disposition and replay lineage. Never discard failed jobs simply because Cloudflare Queues retention expires.
- \`woo_sync_runs\` for scheduled/manual runs, per-connection cursor, counts, duration, rate-limit and warning summaries; indexes on \`state,next_attempt_at\` and \`connection_id,state\`.

### 0018_woo_online_order_effects.sql

- \`woo_order_lines\`: key \`(connection_id, woo_order_id, woo_line_item_id)\` with remote product/variation IDs, mapped local variant, fulfillment store **snapshotted at first commitment**, ordered quantity, desired/committed reserved quantity, refunded quantity and last fetched revision.
- \`woo_stock_effects\`: key for connection + remote order + remote line + effect sequence/revision; store actual signed quantity, local movement ID, source snapshot digest. D1 batch inserts effect, movement, and order projection atomically, using CAS on cumulative applied quantity; no negative stock.
- \`woo_order_revisions\`: remote ID, revision/hash, currency, payment/fulfillment status, last snapshot, needs-review code and reconciliation timestamp. Keep original snapshots without customer PII beyond operational necessity.
- Unique constraints on every **business effect**, not just every event delivery. A changed remote order or retry must not create another online order row or repeat a movement.

Each migration must pass on a fresh D1 and on a populated \`0015\` database backup. Include rollback/restore rehearsal and explicit invariant checks. No destructive conversion in the first release.

## 5. Integration behavior: product and variation discovery

1. Connect with an explicitly approved HTTPS origin, validate credentials via read-only Woo endpoint, and choose the default fulfillment store. Connection is **paused until initial mapping review**.
2. Pull \`/wp-json/wc/v3/products\` in bounded pages. For \`type=variable\`, enumerate \`/products/{product_id}/variations\` in pages; persist each variation ID and attribute tuple separately. For simple products, create one explicit simple-variant mapping. Record unsupported grouped/external/bundle types as skipped with reason.
3. Parse prices as strings using the **actual remote and organization currency**; same-currency only for v1. Never convert silently. Retain sale/current price snapshots, attributes, availability, tax settings and status; do not treat HTML descriptions as safe markup.
4. Apply catalog Woo-owned fields (name, SKU, barcode, variant attributes, price and publication state) only to approved links. Stock remains Storefront-owned. Imported \`tax_class\` cannot imply a valid jurisdictional tax percentage without a configured mapping.
5. Match order: existing explicit ID link, then unique verified SKU/barcode suggestion, then human review. Never automatically match a remote variation to any local variant solely by parent product.
6. Persist parent/variation deletions as tombstones; do not delete historical local variants/order references. Rename/reorder/new variation IDs preserve stable links where identity matches; ambiguous swaps go to conflict review.
7. Model remote price and stock separately. UI should clearly label price/catalog ownership and lock Woo-owned edits unless an override policy has been explicitly approved and audited.

## 6. Webhook acceptance and order processing

- Verify HMAC SHA-256 against **raw body bytes** before JSON parsing, with a constant-time comparison, strict byte-size cap, allowed topic list, configured connection and optional webhook ID validation. Rotate secrets with an overlap window if a new secret is provisioned.
- Persist connection + delivery ID + topic + payload digest atomically. For absent delivery ID, use a deterministic fingerprint and allow periodic reconciliation to recover identical payloads that represent a later legitimate state. \`202\` for accepted; \`200\` for duplicate; \`401\` bad signature; retryable \`503\` when durable storage unavailable.
- Supported events: product created/updated/deleted, order created/updated/deleted, relevant variation changes (typically via parent-product rescan), and cancellations/refunds. **Treat webhooks as change notifications**, not authoritative mutable stock instructions.
- Queue worker always fetches canonical current Woo product/order/refund via the vetted egress client, so out-of-order webhooks converge to the same latest state. Persist an observed version/hash and detect older snapshots.
- Paid-order mapping applies only after all eligible lines are mapped and store location is valid, under a chosen status policy. Never partially deduct an order and then claim success without recording the exception. An unresolved line blocks the order stock application (or uses a separately reviewed partial policy).
- Cancellations/failed orders and refunds calculate the *desired cumulative* reserved quantity; apply only the difference, with D1 effect+movement transaction. Refund-to-restock depends on Woo refund semantics and an explicit policy; ambiguous returns require operator review rather than automatically increasing stock.
- A duplicate webhook, repeated poll, changed status and concurrent workers must leave **one** online order projection and the correct net stock effect. Use conditional lease ownership/fencing plus unique constraints and CAS.

## 7. Outbox delivery, retry strategy and reconciliation

- On a physical stock movement affecting an approved mapped variant and fulfillment store, create or update a **coalesced desired-state stock outbox entry** atomically with local ledger changes. Key by remote variation (or simple product), store version and connection.
- Push \`PUT /products/{id}\` for simple products or \`PUT /products/{parent}/variations/{variation}\` for variable products, with \`manage_stock\`/stock quantity according to Woo's parent vs variation stock-management mode. For inherited parent-managed stock, do **not** write independent variation quantities; show and enforce the policy in review.
- Read-back or compare remote quantity/version after an uncertain response; never blindly decrement. Detect remote manual edits and apply the Storefront-owned policy (overwrite on next reconciliation) or pause when merchant opted for conflict review.
- For \`429\`, honor bounded \`Retry-After\`; for \`408/5xx\`, timeout or network failure, exponential backoff with jitter (suggest 30 seconds, 2 minutes, 10 minutes, 30 minutes, 2 hours, 6 hours, cap 24 hours). Limit retry attempts (suggest 8) and age (suggest 72 hours); dead-letter once exhausted. Auth \`401/403\`, invalid mapping \`404\`, and unsafe destination should quarantine/stop, not blind retry.
- D1 claims must be compare-and-swap leased with expiry and fencing; a worker dying after Woo accepts a PUT can retry the **same desired absolute value**. Only acknowledge the D1 item after verified remote convergence.
- Cron schedule: small sweep every 5–15 minutes for due inbox/outbox jobs and expired leases; incremental catalog/order reconciliation hourly or on configured cadence; daily full sliding-window audit with overlap and date cursor. Process bounded pages, observe Woo rate limits, and maintain per-connection checkpoints. Exact frequency should be tuned to Free-plan quotas.
- Cloudflare Queue push is optional for low latency; queue ACK never substitutes for D1 processed status. Queue DLQ helps operational visibility but D1 dead-letter records are authoritative, durable and manually redrivable.
- Rate-limit per origin/connection, maximum parallel requests, response byte limit, timeouts and request budgets. Pause a connection on repeated credentials/SSRF/authorization failures and surface diagnostics rather than draining retries endlessly.

## 8. SSRF and DNS-rebinding requirements — release blocker

Existing \`safeUrl\` regex is **necessary but insufficient**. A hostname that looked public during registration can later resolve to localhost, RFC1918, link-local, metadata or other private ranges.

1. Canonicalize IDNA hostname and origin; HTTPS 443 only, no userinfo, fragments, arbitrary paths or query; explicit blocked hostname suffixes, IPv4/IPv6 literals, encoded IP forms, trailing dots, local names, self-origin and metadata endpoints. Pin **approved merchant origin** in immutable connection settings.
2. At each network operation, validate DNS A/AAAA/CNAME chain, rejecting private/reserved/loopback/link-local/multicast/IPv4-mapped IPv6, CGNAT, metadata and suspicious aliases. Do not trust an old registration-time DNS result or a simple DNS cache.
3. **Enforce allowed destination at connection time** using an egress component capable of validating and pinning the actual peer IP, preserving the original hostname for TLS certificate/SNI verification. Cloudflare Worker \`fetch()\` does not expose a general-purpose pinned final-peer check; a separate public-only egress proxy/service binding (potentially on existing Oracle VPS) or independently audited equivalent is mandatory before accepting arbitrary merchant-owned domains in production. A DNS preflight followed by ordinary Worker fetch leaves a TOCTOU rebinding window.
4. Reject *all* redirects (\`redirect:'error'\`); enable and test the \`fetch_redirect_error\` compatibility flag for pre-Dec-2026 compatibility dates, along with appropriate \`global_fetch_strictly_public\` routing when used. Those flags are defense-in-depth, **not proof of a pinned IP**.
5. Permit only generated Woo v3 REST endpoint templates and encoded numeric IDs/page numbers; no user-supplied path or third-party product URL in outgoing requests. Separate untrusted image downloads from authenticated API fetches.
6. Limit response size, media type, DNS/connection timeout, idle time, request budget, endpoint retries and credential use. Redact Basic Auth headers, secrets, payload PII and DNS answers in customer-facing errors. Distinguish egress security violation (quarantine) from ordinary provider outage (retry).
7. CI tests: local DNS resolver stubs returning private IP, public-to-private flip between resolution and connect, CNAME to private, IPv4-in-IPv6, split A/AAAA, redirect to metadata, localhost and decimal/octal IP notations, oversized JSON and credential leak attempts. The connection-time gate must fail closed under rebind.

**Design decision before code merge:** explicitly approve and deploy the verified public egress enforcement option. Without it, a hardened URL parser can mitigate common SSRF paths but cannot satisfy the DNS-rebinding completion requirement.

## 9. Merchant-facing experience

Add a dedicated \`WooCommerce 2.0\` integration workspace within \`Integrations.tsx\`:
- Connection health/last successful sync, approved origin, fulfillment store policy, webhook setup/test, secret rotation and connection pause/resume.
- Product mapping review: parent + each variation, attributes/SKU/barcode, linked local variant, proposed changes, unmapped/deleted/conflicted badges; bulk approve only on conflict-free cases.
- Field ownership and change preview: Woo name/variant attributes/price, Storefront physical stock; show proposed overwrites before activation.
- Orders & stock exceptions: remote ID, paid/cancelled/refund state, fulfillment location, stock applied/released quantity, missing variation, last reconcile, retry state.
- Diagnostics: inbox/outbox ready/retrying/dead counts, oldest work age, queued due time, last webhook, last success, remote API latency, per-connection rate-limit status, error category and redacted correlation ID.
- Operator controls: pause, resume, schedule sync, retry one job, redrive reviewed DLQ, remap variation, approve field conflicts, set store, trigger full reconciliation. Require \`integrations:manage\` or narrower new permission; audit actor, reason and before/after.
- No "synced" or "paid" badge from merely receiving a webhook. Show **received / fetching / applied / remote confirmed / conflict / dead-letter** accurately.

## 10. API contracts (all authenticated and tenant-scoped except signed webhook)

Suggested additions; keep \`/api/v1/integrations/woocommerce/\` prefix:
- \`GET /status\`, \`PATCH /settings\` (status, fulfillment policy, schedules), \`POST /test-connection\`, \`POST /pause\`, \`POST /resume\`, \`POST /rotate-webhook-secret\`.
- \`POST /discover\` and \`GET /sync-runs\` (bounded, resumable mapping discovery).
- \`GET /mappings?state=...\`, \`POST /mappings/:id/approve\`, \`POST /mappings/:id/remap\`, \`GET /conflicts\`, \`POST /conflicts/:id/resolve\`.
- \`GET /inbox\`, \`GET /outbox\`, \`GET /dead-letters\`, \`POST /jobs/:id/retry\`, \`POST /dead-letters/:id/redrive\` and \`POST /reconciliation/run\`.
- \`GET /orders?stockState=...\` and \`GET /orders/:id\` for current online order projection and line-level stock effects.
- Existing \`/connect\`, \`/sync\`, \`/sync-orders\`, \`/push-stock\` become orchestrator/front-end compatibility shims that **enqueue D1 jobs**; no long sequential remote loops in synchronous HTTP handlers.
- All mutable operator endpoints require CSRF, RBAC and audit; jobs use stable idempotency keys and server-generated remote URL templates.

## 11. Implementation sequence and ownership

Keep feature work in **one PR-F branch**, with small reviewable commits. Do not merge half-built integration behavior:

| Slice | Deliverable | Required test gate |
|---|---|---|
| F1 | Schema migrations, typed policies, egress interfaces, pure Woo parsers and migration/backfill scripts | Fresh + populated D1 migration; no cross-tenant mapping |
| F2 | Public egress security gateway and immutable approved origins | SSRF/DNS-rebind unit, integration and deployed gateway verification |
| F3 | Variation-aware catalog discovery and staged mapping review | Simple/variable, reordered, deleted, duplicate SKU and parent-managed stock |
| F4 | Signed inbox, durable jobs, connection leases and canonical remote fetch | duplicate/out-of-order/bad signature/poison webhook and worker crash |
| F5 | Online order desired-state reducer and movement effect ledger | paid/cancel/partial refund/order edit/concurrent replay with stock invariants |
| F6 | Durable outbox, absolute stock PUT, retry/backoff/DLQ and read-back | 429, 5xx, timeout-after-commit, changed remote stock, auth expiry |
| F7 | Cron/Queues reconciliation, cursor checkpoints, drift detection and quotas | missed webhook, queue expired, long outage, rescan variation edits |
| F8 | Merchant review/diagnostics UI, access controls, docs and rollout tools | owner/manager workflows, redrive audit, accessibility and responsive browser |

Recommended implementation order: **F1 + F2 first**, then F3 → F5, F4 → F6 → F7, F8 last, with mock provider and real D1 tests maintained throughout. No early activation of live two-way inventory writes.

## 12. Mandatory failure-mode acceptance matrix

- Duplicate webhook delivery, two simultaneous worker leases, replay after consumer crash: one order projection and one net stock effect per remote line.
- Out-of-order \`completed → processing\` webhook or old catalog update: canonical remote fetch and version guard prevent rollback.
- Simple product → variable product with new IDs, removed/reordered variation, duplicate SKU, inherited parent stock: no accidental mapping to unrelated variant, conflicts are reviewable.
- Missing fulfillment store, deleted location, foreign organization ID, unsupported currency, tax mismatch: no stock movement and clear exception.
- Order cancellation, restock-eligible partial refund, restock-not-authorized refund and subsequent re-purchase: no excess restock/oversell, stock effects sum to intended quantity.
- Woo provider returns 429, 401/403, 404, 5xx, TLS error, outage after remote PUT succeeds, malformed/oversize response: correct bounded retry, quarantine or dead-letter; eventual convergence on recovery.
- Local stock changes during remote outage: versioned intents coalesce safely, and latest absolute quantity wins after reconnect.
- Worker/queue downtime >24h, repeated Cron, delayed queue delivery: D1 rehydrates outstanding work, no loss or duplicate application.
- DNS public→private flip, metadata hostname, alternate URL notation, redirect, self-loop, credential leakage attempt: outbound request fails closed before private peer connection.
- Two organizations connected to similar external product/order IDs cannot read or modify each other's data.
- All operations maintain audit and role permissions; no UI displays an unverified stock push as confirmed.

### Completion gate

**Done** only when:
1. All F1–F8 behavior is implemented behind inactive feature flags and documented migration/restore steps;
2. All acceptance scenarios pass against a real local Worker + D1 with an in-process/mock Woo REST server, with a separate deployed egress security validation;
3. A controlled Woo sandbox staging integration survives repeated replay/outages/mapping changes and reconciliation reaches zero unexplained drift;
4. Runbook includes key/secret rotation, pause, retry, dead-letter/redrive, schema restore and per-connection isolation;
5. Both existing CI workflows remain green, new Woo integration suite is green on exact head, and security/financial review signs off;
6. Feature activation, migrations on populated production and deployment remain separate explicitly approved steps.

### Official references (verified 2026-11-30)

- Woo REST v3 variations: https://developer.woocommerce.com/docs/apis/rest-api/v3/product-variations/
- Woo REST v3 orders/refunds: https://developer.woocommerce.com/docs/apis/rest-api/v3/orders/ and https://developer.woocommerce.com/docs/apis/rest-api/v3/order-refunds/
- Woo webhook HMAC and delivery headers: https://developer.woocommerce.com/docs/apis/rest-api/v3/webhooks/
- Cloudflare Queues Free pricing/retention: https://developers.cloudflare.com/queues/platform/pricing/
- Cloudflare Queue DLQ and retries: https://developers.cloudflare.com/queues/configuration/dead-letter-queues/
- Cloudflare Worker cron: https://developers.cloudflare.com/workers/configuration/cron-triggers/
- Cloudflare Workers strict fetch: https://developers.cloudflare.com/workers/runtime-apis/fetch/
- Redirect error compatibility (new Nov 2026): https://developers.cloudflare.com/changelog/post/2026-11-28-fetch-redirect-error/
