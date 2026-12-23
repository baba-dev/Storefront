# Barcode linking, camera scanning and labels: PR-B status and PR-A alignment

**Status:** informational. PR-A (#65, migration 0050) shipped the server side of everything PR-B asked for in the design (`docs/superpowers/specs/2026-12-21-barcode-linking-design.md` §10), so this is no longer a request. It records what the web ships today, what it will adopt next, and the few questions left for PR-A. **From:** PR-B (frontend). **Owner of server changes:** PR-A.

## Why
Every physical unit should resolve to exactly one catalog entry, whether the shop uses manufacturer barcodes or prints its own. The web now supports scanning anywhere (keyboard scanner or phone/tablet camera), one linking flow for unknown codes, a `/labels` page, and a richer product-form barcode section.

## What PR-A delivered (verified in `docs/api-contract.md`, "Scanning and linking")
| Design item (§10) | PR-A delivery | Web today |
|---|---|---|
| 1. Exact code before scale-label parsing | `GET /catalog/scan-lookup` (serial, then exact SKU/primary/alias, then scale EAN) | Live adapter already orders serial → exact (`GET /variants?barcode=`) → scale lookup client-side |
| 2. Reject codes that look like scale labels | 422 `RESERVED_CODE` for an exact code that matches an active weighted PLU | `classifyCode` and `barcodeBlock` block the same shape before save; the server error is shown if it still arrives |
| 3. Store-code generator | `POST /variants/:id/barcode/generate` returns `SF` + 8 Crockford base32 + Luhn mod-32 | Demo and the product form generate the identical format locally (`lib/scan/store-code.ts`) |
| 4. Audit direct barcode edits | `PATCH /variants/:id` writes `variant.barcode.updated` with `source` | Web does not send `source` yet |
| 5. Atomic make-main | `POST /variants/:id/barcode/make-main` | "Upgrade to store code" does add-alternate then PATCH (two calls); both codes stay valid if the second fails |
| 6. Cashier linking after manager approval | `POST /auth/manager-override` `{action:'barcode_link',…}` then `POST /variants/:id/barcode/link` | Cashiers are told "Ask a manager to link it"; managers link directly |

## What PR-B will adopt next (not in this PR)
1. Switch the live `findVariantByCode` to `GET /catalog/scan-lookup` (needs a store id; keep the current chain as the no-store fallback) so the server is the single authority for priority and reserved codes. Not done here because it could not be verified against a running Worker in this session.
2. Send `source` (`scan_wedge`, `scan_camera`, `manual`) on barcode writes.
3. Use `make-main` for "Upgrade to store code".
4. A cashier link flow: manager PIN dialog, then `barcode/link`.

## Questions for PR-A
- Does `GET /variants?barcode=` match alternate codes exactly (case/UPC-A normalised like `scanCodeKey`)? The web assumes yes for its fallback path.
- Is `scan-lookup` expected to be callable offline-queue-style? The web treats it as online-only and resolves from the cached catalog first.

## Web behaviours that need no server change
Camera and wedge input, the link sheet, the labels page, receiving and count scanning, and the register toast all use existing endpoints.

## Bulk store-code generation (requested for the Barcodes page)
The web Barcodes page generates store codes for every variant that has none. Today that would be one `POST /variants/:id/barcode/generate` per variant from the browser, so PR-B asks for one batch endpoint.

`POST /variants/barcode/generate-bulk` (permission `catalog:write`)
- Body: `{ "variantIds": string[] }`, 1 to 100 unique ids (400 otherwise).
- Response `data`: `{ "results": [{ "variantId": string, "status": "generated" | "already_has_code" | "inactive" | "not_found" | "failed", "barcode"?: string }] }`, one entry per requested id.
- Each variant is independent: one failure never rolls back another. A variant that already has a primary code is never changed (`already_has_code`, with that code in `barcode`), so a repeat call is safe and generates nothing new.
- Same code rules as the single endpoint (`SF` + 8 Crockford base32 + Luhn mod-32 check, Code 128; no collision with any exact code, alias, SKU or weighted PLU).
- Audit: one `variant.barcode.generated` row per generated variant, plus one `catalog.barcodes.bulk_generated` row for the batch with the count.

Web behaviour until it exists: a 404, 405 or 501 from this path becomes `UNSUPPORTED_FEATURE`; the page disables the bulk button with "Bulk generation needs a server update. You can still generate codes one at a time." and per-row Generate keeps working. Demo mode implements the same contract locally.
