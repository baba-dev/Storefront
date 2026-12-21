# PR-B contract notes for PR-A

PR-B consumes `docs/api-contract.md`. The UI types live in `apps/web/src/api/types.ts` until `@storefront/contracts` publishes
response schemas. Everything below goes **beyond** the written contract and needs PR-A to confirm or change it.

## Assumed response shapes / fields
- `GET /auth/me` → `{ data: { user, organization|null, role, stores[], csrfToken } }`. The CSRF token is held in memory only and sent as `X-CSRF-Token` on mutations.
- `GET /products` embeds `variants[]` (with `priceMinor`, `taxRateBps`, `trackStock`, `allowBackorder`, `barcode`).
- `POST /checkout`: `tender.amountMinor` is the amount **tendered**; for cash it may exceed the total and the receipt returns `payments[].changeMinor`. Optional `customerId` is sent when a customer is attached. The UI never sends prices, totals, tax, tenant or store ids; line `discountMinor` includes any order-level discount, allocated across lines (largest remainder).
- `POST /checkout` and `GET /orders/:id/receipt` return `{ order{lines,payments,totals,status}, store, organization{receiptHeader,receiptFooter}, printedAt }`.
- `409 STOCK_CONFLICT` should carry `details: [{ variantId, name, available }]` (enables "reduce to available").
- Organization: `defaultTaxRateBps`, `taxInclusive`, `cashRoundingMinor`, `receiptHeader`, `receiptFooter`, `plan`.
- Register sessions: close body `{ countedCashMinor, notes }`; response adds `expectedCashMinor`, `varianceMinor`, `summary{orderCount,totalMinor,byTender[]}`.
- Returns: `POST /orders/:id/returns` body `{ idempotencyKey, reason, restock, refundTender, lines:[{orderLineId, quantity}] }` with `Idempotency-Key` header.
- Reports: `summary` → `{ grossSalesMinor, netSalesMinor, orderCount, averageOrderMinor, refundsMinor, taxMinor, byTender[], byDay[] }`; `products` → `[{variantId,name,sku,quantity,revenueMinor}]`.
- Catalog import: `POST /catalog/imports` `{csv,dryRun:true}` → preview; `{importId,commit:true}` → `{created}`.
- Transfers: `POST /inventory/transfers {fromStoreId,toStoreId,lines}` and `/:id/receive`.
- Woo: `status` may include `fieldOwnership{catalog,price,stock}`, `lastError`, `pendingOutbox`.

## Gaps (UI shows honest "not available" states instead of faking)
- Password recovery endpoint (`POST /auth/password-reset`) and email-verification resend.
- `POST /variants` is used for adding variants to an existing product.
- Product media upload still needs the R2 `MEDIA` binding per environment, and billing/plan management is read-only.
- `customerId` filter on `GET /orders` (customer history is filtered client-side per store).
- Server support for replaying **provisional offline cash sales** (same `POST /checkout` + original idempotency key). The UI queue is enabled in demo, and in live only with `VITE_PROVISIONAL_QUEUE=true`.

## Edits outside PR-B paths
- Root `package.json` `test` script now runs domain + ui + web tests (previously domain only).
- `.github/workflows/ci.yml`: added a Playwright E2E job.


## Update: now supported by the Worker and wired in the UI
Password reset/verify/resend (`/reset-password`, `/verify-email` pages), `GET /billing/plan` (Settings → Plan), `GET /inventory/transfers` (single-item transfers),
`POST /register-sessions/:id/cash-movements` (pay-in/out; no idempotency key, so the UI never auto-retries an unknown outcome),
WooCommerce operations are covered by the Woo 2.0 workspace (PR-F).
No longer gaps: password recovery, transfers list, cash pay-in/out, subscription view (read-only), WooCommerce orders/push-stock (Woo 2.0).

## Slice 3 notes (images, suppliers, purchase orders)
- **Media storage is not bound in `apps/api/wrangler.jsonc`** (no `r2_buckets` / `MEDIA`), so `POST /media` answers `503 STORAGE_UNAVAILABLE` in local dev and any environment without the binding. The UI shows a clear "photo storage isn't available" message. To verify uploads locally, run wrangler with a temporary config that adds
  `"r2_buckets":[{"binding":"MEDIA","bucket_name":"storefront-media-local"}]` (local R2 is simulated). Production needs a real bucket per environment (see docs/deployment.md).
- `POST /media` takes the raw image body with `Content-Type: image/png|jpeg|webp` (<= 2 MB); the UI links it with `PATCH /products/:id { imageAssetId }`. Images are private: `GET /media/:id` needs the session cookie, so offline the UI falls back to the product artwork.
- Purchase-order receipts are idempotent (`Idempotency-Key` + body key). The UI reuses the key when the outcome is unknown. `POST /purchase-orders` has no cancel/edit endpoint yet, so the UI only creates and receives.

## Update: gaps closed since the first slice (verified against `apps/api/src` routes)
No longer gaps: audit-log listing (`GET /audit-log`), per-staff reports (`GET /reports/cashiers`), manager override and PIN switching (`POST /auth/manager-override`, `/auth/pin-switch`, `/team/me/pin`), split tender (`tenders[]`, max 5), server quotes (`POST /checkout/quote` + `quoteToken`), weighted items, serials/IMEI, batches/expiry, bundles, stock counts, reorder policies, receipt sharing (private links, email, gift receipts), customer display pairing and offline recovery reviews.
Still open: product media needs the R2 binding per environment; purchase orders have no cancel/edit; loyalty/store credit, promotions, and an hourly sales report do not exist yet; the receipt WhatsApp/SMS hand-off is client-only and delivery is never confirmed.
Provisional offline cash replay is server-supported (idempotent replay, reconciled payments return `OFFLINE_PAYMENT_ALREADY_REVIEWED`) but stays off in live builds unless `VITE_PROVISIONAL_QUEUE=true`.
