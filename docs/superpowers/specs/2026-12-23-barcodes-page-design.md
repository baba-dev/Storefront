# Barcodes page: registration and bulk generation

Status: proposed, awaiting approval. Owner: PR-B (`apps/web/**`, `packages/ui/**`). One server dependency (bulk endpoint) belongs to PR-A and is requested, not built, here.

## Intent
Shops need one place to get every physical product tied to exactly one catalog entry, like the YITH Barcodes manager: see coverage at a glance, generate store codes for everything that lacks one in one action, register (scan or type) manufacturer codes, and fix problem codes. Printing stays on `/labels`.

## Goals
- A `/barcodes` page with a sidebar entry (Products section, "Barcodes").
- Coverage cards and a filterable table of variants with per-row Generate, Upgrade legacy code and Print label.
- **Bulk generate** store codes for all variants without a code, through a server bulk endpoint, with confirm, progress, cancel and a result summary.
- **Register**: scan or type a code, see who owns it, or link it to a product (the existing link sheet).
- Move Link mode and the per-row Generate button off `/labels`. `/labels` keeps the print queue, preset/format options and printing.

## Non-goals and anti-goals
- No new code sources (SKU, product id, sequence) or formats; the store code stays `SF` + 8 Crockford base32 + Luhn mod-32 check, Code 128. SKU-based codes would collide with SKU lookup; sequences are guessable and can clash with manufacturer codes.
- Never overwrite or change an existing primary code. A bulk run must never end silently half-done.
- No server, migration or contract-package edits in this PR.

## Approaches considered
- A. Browser loops over the single-code endpoint. Works today; many requests, one audit row per variant.
- **B. New server bulk endpoint (chosen by the user).** One request per chunk, one batch audit entry, server-side atomicity per variant. Costs a PR-A dependency: live-mode bulk is unavailable until it ships.
- C. A now, B later. Rejected by the user.

## Server contract requested from PR-A (appended to `docs/handoffs/pr-b-barcode-request.md`)
`POST /variants/barcode/generate-bulk` (permission `catalog:write`). Body `{ variantIds: string[] }`, 1–100 ids. Response `{ results: { variantId, status, barcode? }[] }` where status is one of `generated`, `already_has_code` (returns the existing code), `inactive`, `not_found`, `failed`. Each variant is independent (one failure never rolls back others). Idempotent: a repeat returns `already_has_code`. Audit: one `variant.barcode.generated` row per generated variant plus one `catalog.barcodes.bulk_generated` batch row with the count. Never changes a variant that already has a primary code.
Until it exists the live adapter gets 404/405/501, maps it to `UNSUPPORTED_FEATURE`, and the page shows "Bulk generation needs a server update. You can still generate codes one at a time." with the bulk button disabled.

## Algorithms
**Coverage** (pure, `features/barcodes/coverage.ts`): over active products' variants, classify each primary code with `classifyCode(code, {weightedPlus})` into `missing` (no primary and no alternates), `alias-only`, `ok`, `legacy` (20… EAN-13 store codes), `problem` (invalid, scale-like) and `duplicate` (the same `scanCodeKey` on more than one variant, including SKUs and alternates). Counts feed the cards; the same classification drives the table filter.
**Targets**: variants whose class is `missing`, in catalog order.
**Bulk runner** (pure, `features/barcodes/bulk.ts`, takes `generate(ids)` and an `AbortSignal`): split targets into chunks of 100; run chunks sequentially; after each chunk merge results and report progress; stop before the next chunk when aborted; a chunk-level failure (network, 5xx, offline) stops the run, keeps results so far and reports how many were not attempted; per-variant `failed`/`inactive`/`not_found` are collected, never retried automatically. Re-running only targets what is still missing, so resuming is the same action. Offline or `serviceReachable=false` disables the button with the reason.
**After a run**: invalidate `['products']` and `['catalog']`; show generated / already had a code / failed counts with reasons; offer "Print labels for these N" that hands the generated variant ids (cap 200, notice if cut) to `/labels`.
**Register box**: `ScanInput` plus the app-wide scan handler. Resolve through `useCatalogResolver`. Found → show the owner (product, variant, which code role) with an Open product action. Unknown → open `LinkSheet` (needs `catalog:write` and online). Linked codes are listed for the session with an Undo-free tally, as Link mode does today.
**Per-row actions**: Generate (single endpoint, preserves an existing primary), Upgrade legacy code (existing add-alternate-then-set-main flow, moved from the product form's helper), Print label (navigate to `/labels` with that id).

## Permissions and modes
Route key `barcodes: 'catalog:read'`; all writes need `catalog:write` and are hidden for read-only roles. Demo mode implements `generateVariantBarcodes` in the demo service with identical semantics and the demo banner stays visible. Live mode uses only the real API.

## UX and accessibility
Warm Minimal styling shared with `/labels`. Cards are a labelled region; the table is paginated (50 per page) with 44 px actions; the bulk dialog is a standard `Dialog` with a live-region progress (`role=status`, announced at start, each 25% and the end) and a Cancel that stays enabled. The bulk bar explains why it is disabled (nothing to generate, offline, read-only, server update needed). Empty store shows a "Add products first" empty state.

## What changes in `/labels`
Remove the Link mode tab and the per-row Generate button. The "No barcode" filter stays and a banner links to `/barcodes` for generating. Existing handoffs (`?ids=`, router state) keep working. The unknown-code scan on `/labels` shows the existing "link it on the Barcodes page" toast with a link action instead of opening the sheet there.

## Testing
Unit: coverage classification (all classes, duplicates across variant/alias/SKU), bulk runner (chunking, cancel between chunks, chunk failure keeps partial results, per-variant failures, idempotent rerun), demo service bulk. Component: page (cards, filters, permissions, unsupported-server state, bulk dialog progress/cancel/summary, register box). E2E (demo): generate in bulk, results, hand off to labels; `/barcodes` and the bulk dialog pass axe with the DEMO banner; `/labels` no longer offers Link mode.

## Open risks
- Live bulk depends on PR-A; until then live shops use per-row Generate.
- Large catalogs: 10 000 missing variants is 100 sequential chunks; the run is cancellable and resumable.
- Duplicate detection runs client-side on the loaded catalog, so it is only as complete as that list.
