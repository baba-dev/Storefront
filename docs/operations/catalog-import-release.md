# PR-J — Durable catalog imports and controlled inventory reconciliation

## Purpose, current release status
This feature imports Storefront .xlsx templates, custom CSV mappings and WooCommerce product CSV exports. It supports multi-variant products, SKU matching, product metadata, tax settings, cost values and opening stock. **Merger is not equivalent to production deployment:** staging remains behind PR-I manual database change control. Migrations `0029`–`0036` must pass PR-I's protected staging change control; the last verified staging baseline had not applied `0029`–`0034`; never bypass schema preflight to deploy the new Worker.

## Stock modes — merchant contract
The setting applies **only to existing variants** in `Update matching SKUs` mode:
- **Preserve** (default): update provided catalog metadata and prices; **do not touch an existing on-hand balance**. For new variants, explicit opening quantities are posted once using a stock movement and asset cost.
- **Set absolute**: treat source quantity as the desired current on-hand amount. An existing quantity of 10 and source quantity 13 results in **+3**, not +13. A source zero is a real absolute zero only when that stock column exists and contains `0`. A missing cell **does not zero stock**. D1 checks the previous quantity in the same atomic batch and refuses concurrent movement (`IMPORT_STOCK_STALE`).
- **Add**: deliberately add a *physical receipt* of the file quantity to existing stock. Only use for new, verified physical deliveries; never use for repeated WooCommerce snapshots. A receipt changes WAC and must have reviewed unit cost.

All modes require a target store for stock movements. The UI displays stock-change counts and requires explicit acknowledgement for add or set. Inventory mutations require catalog, pricing **and** inventory permissions. Missing cost, unit, tax, tax mode or tracking columns preserve existing values. A costless imported asset is not a claim of purchased value: record a valid unit cost or perform an authorized revaluation.

## Exactly-once batch protocol
1. Parse the file client-side with exact minor-unit arithmetic. Invalid quantities, malformed prices, duplicate SKUs and missing parent variations are surfaced by row. The file itself is not uploaded to the Worker; the Worker receives bounded typed product batches.
2. For each batch, calculate `SHA256(JSON.stringify(products))` and register the ordered hash manifest plus store/SKU/stock modes through `POST /api/v1/catalog/import-jobs`. The server derives a unique tenant-specific manifest fingerprint and creates (or reuses) a durable D1 job.
3. `POST /api/v1/catalog/imports` commits a single batch, with `jobId`, `batchIndex`, matching payload and original idempotency reference. The **product writes, stock movements, audit event, unique batch receipt and job progress** execute in the same D1 batch transaction.
4. On an uncertain network outcome, **re-upload the identical file with identical settings**. The server returns the existing job, existing receipts and completed indices; previously committed batches are counted, not re-applied. A changed payload for an existing batch index is rejected. Do not create new manual adjustments until the job's D1 receipts and stock movements have been inspected.
5. A multi-batch plan is deliberately **not globally atomic**: earlier completed batches remain committed if a later batch fails. The recoverable job summary is the operator's reconciliation source. To undo it, prepare a reviewed compensating movement; deleting local browser cache does not revert a stock ledger.

Job endpoints: `POST /catalog/import-jobs`, `GET /catalog/import-jobs`, `GET /catalog/import-jobs/:id`. Every job query is organization-scoped; pricing permissions are required, and source file bytes/PII are not stored in the database. Manifests, per-batch responses and audit counts are retained until a separately designed retention policy is approved.

## New physical delivery vs safe re-upload
- **Default remains recover/replay:** the same file, mapping, store, SKU mode, stock mode and hash manifest always returns the original job and receipts. A merchant cannot accidentally add stock twice by uploading the same file again.
- **Explicit new delivery:** only a completed canonical import with `Update matching SKUs`, `Add stock` and an authorized store is eligible. The merchant selects **New physical delivery**, enters a supplier invoice/delivery reference (4–80 characters), and separately confirms the physical stock and valuation. This is **not** appropriate for a WooCommerce current-stock snapshot.
- The client re-registers the original manifest, then calls `POST /catalog/import-jobs/:id/new-delivery` with `{ deliveryReference, confirmPhysicalReceipt: true }`. The server creates a separate tenant-bound manifest and D1 job, holding the original hashes, store and import modes immutably. The source job must be fully committed.
- The supplier reference is NFKC-normalized, trimmed, whitespace-collapsed and case-insensitive for uniqueness. `(organization, original job, normalized reference)` has a D1 unique index. **Retry with the same reference after a lost response**: returns the same job and its existing batch receipts. A distinct physical shipment needs a distinct reference and explicit acknowledgement.
- The second receipt is still batch-atomic (not whole-file atomic). A network interruption after some batches requires re-uploading the identical source file/settings with the **same reference**. Audit logs record the authorization, and `GET /catalog/import-jobs` shows each delivery reference for reconciliation. Never generate a fresh reference just because an upload timed out.
- If a prior source import remains incomplete, the server rejects new-delivery creation: finish or recover the original before beginning another shipment. Foreign-tenant job IDs, changed batch contents, and stock-mode mismatches are denied.
- Approval audit and stock movements are separate: the authorization only creates the pending job; inventory changes occur when its immutable, idempotent batches are committed. A completed job is never automatically replayed as a fresh physical receipt.

## Duplicate SKU / grouping integrity
SKU uniqueness is enforced in SQLite with an organization-scoped, lowercased trimmed unique index. Existing data must be normalized and deduplicated **before applying migration 0034**:
```sql
SELECT organization_id,lower(trim(sku)) normalized_sku,COUNT(*) occurrences
FROM variants WHERE sku IS NOT NULL AND trim(sku)<>''
GROUP BY 1,2 HAVING COUNT(*)>1;
SELECT organization_id,lower(trim(name)) normalized_name,COUNT(*) occurrences
FROM categories GROUP BY 1,2 HAVING COUNT(*)>1;
```
Do not automatically rename existing merchant SKUs or merge categories during migration; resolve each duplicate with tenant review and a documented mapping. Multi-variant Storefront spreadsheets require the **Product Group** column. Woo variable products link using explicit Woo parent ID/SKU; imported groups whose matching SKUs already belong to different local products are rejected, not reassigned.

## Rollout and acceptance
- Apply migrations 0033 (catalog metadata), 0034 (indexes/import jobs/snapshot guard), 0035 (tracking integrity), and 0036 (durable repeat deliveries) **only after** earlier 0029–0032 money-integrity migrations. Use the separately approved `staging-d1-migrate` workflow with maintenance/closed-shifts, pre-change Time Travel bookmark, private R2 export and isolated restore proof.
- Check the new unique-index preflight and the `0035` untracked-stock preflight against populated staging data. For `0035`, audit `SELECT v.organization_id,v.id,COUNT(DISTINCT sb.store_id) AS affected_stores,SUM(sb.quantity) AS total_quantity FROM variants v JOIN stock_balances sb ON sb.variant_id=v.id AND sb.organization_id=v.organization_id WHERE v.track_stock=0 AND sb.quantity<>0 GROUP BY v.organization_id,v.id` privately; any rows require tenant-approved reconciliation before migration. The migration itself fails on outstanding legacy untracked stock instead of changing quantities silently. Exercise real Worker/D1 CI suite `catalog-import` and legacy transaction suites, including concurrent SKU creation, cross-tenant job retrieval, cost-preserving updates, add vs set quantities, negative WAC outflow and changed-payload rejection.
- Test browser refresh/network loss after the first of multiple batches, reupload same file and verify job receipt count, ledger quantity and total cost remain unchanged on replay. Test concurrent `PATCH /variants/:id` tracking disable against a receipt, movement, or refund: one writer must fail with HTTP 409, and inventory must never remain nonzero on an untracked variant. Run the dedicated SQL trigger tests (`python3 -m unittest discover -s tests -p 'test_stock_tracking_guard.py'`).
- Import a real, representative WooCommerce variable-product export. Inspect currency, tax class, category hierarchy, omitted cost/tax columns and barcode mapping; not every Woo plugin custom field is supported. Confirm storefront stock integration has a single agreed owner of truth to avoid circular sync.
- Validate 0/2/3-decimal currency XLSX exports, hidden formula attacks, large sheets, CSV quoting, extension errors and 58/80 mm barcode retail workflows.
- Verify Cloudflare Workers Paid CPU and D1 size/statement quotas under a merchant-scale batch, rate limits, R2 backups, alert delivery and one supervised store reconciliation. The smoke and real-Worker CI run in a disposable local database and cannot certify live merchant accounting.

## Rollback
A code rollback cannot unapply schema or undo already committed stock movements. Pause imports, inspect `catalog_import_jobs` and `catalog_import_batch_receipts`, review stock movements with the job's reference ID, and use an approved forward fix or reviewed restore. Never erase batch receipts to force an import retry; that defeats financial idempotency.
