# Barcodes page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A `/barcodes` page (sidebar entry) for coverage, bulk store-code generation through a server bulk endpoint, and code registration, with bespoke artwork; `/labels` keeps printing only.

**Architecture:** Pure, tested helpers (`coverage.ts`, `bulk.ts`) feed a page built from small components. Bulk generation goes through one new API method `generateVariantBarcodes(ids)`: real in the demo service, a request to a PR-A endpoint in live mode that degrades to "needs a server update" when absent. Artwork is inline SVG driven by the real Code 128 encoder and the existing colour tokens, so it is correct in light and dark.

**Tech Stack:** React 19, TS, react-router 7, TanStack Query, Vitest + Testing Library, Playwright + axe, `@storefront/ui`, `@storefront/domain` (`encodeBarcode`, `scanCodeKey`).

**Spec:** `docs/superpowers/specs/2026-12-23-barcodes-page-design.md`

## Global Constraints

- PR-B only: edit `apps/web/**`, `packages/ui/**`, `docs/**`. Never edit `apps/api`, `packages/domain|db|contracts` or migrations; the bulk endpoint is a request in `docs/handoffs/pr-b-barcode-request.md`.
- Bulk endpoint (requested): `POST /variants/barcode/generate-bulk`, body `{variantIds: string[]}` of 1–100, response `{results:[{variantId,status,barcode?}]}`, status ∈ `generated | already_has_code | inactive | not_found | failed`.
- Constants: chunk size 100, table page 50, label handoff cap 200, touch targets ≥ 44 px (`--hit`), WCAG AA contrast, true dark mode, `prefers-reduced-motion` respected, sentence-case copy, one action keeps one name through its flow.
- Never overwrite an existing primary code. Demo mode keeps the DEMO banner; live mode never uses local fake state for these writes.
- Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_018caQc2s56rCNJcpZRGifTe`. TDD: failing test first, watched failing.

## Visual direction (bespoke artwork and UI)

The app's Warm Minimal system stays (CLAUDE.md pins it): Inter, neutral canvas, `--accent` burnt orange, true-black dark mode. The page's identity comes from one memorable device: **the coverage strip**. A wide strip of real Code 128 bars (modules from `encodeBarcode('SF-COVERAGE')`, repeated/cropped to width) where the share of variants WITH a code is drawn as solid ink bars and the share still without a code as empty dashed bar outlines; legacy/problem shares are bars in `--warn`/`--danger`. Segments are the filters (click "No code" to filter the table). While bulk-generating, an accent scan line sweeps the strip and bars fill in as results arrive; reduced motion shows the fill with no sweep.

Plan check against defaults: the first draft was four identical stat cards with big numbers; replaced by the strip plus one sentence ("412 of 560 variants have a barcode.") so structure carries information. No new typeface (Inter, tabular numerals, existing `.mono` for codes), no numbered markers, no eyebrow labels, motion only in answer to the generate action. Empty state gets a small bespoke "shelf tag with a scan beam" SVG.

```
Barcodes                                          [Generate store codes for 148]
412 of 560 variants have a barcode.
▐█▌█▐██▌▐█▌▐█ ▌██▐▌▐ ┆┆┆ ┆┆┆ ┆┆ ┆┆┆┆  ← solid = has code, dashed = no code, tinted = needs a look
 412 have a code · 148 no code · 9 legacy · 3 need a look          (each is a filter)
[ Scan or type a code to register ………………………] [Scan]
┌ table: product/variant · code (mono) · status chip · [Generate] [Upgrade] [Print label] ┐
```

## Review Focus

- A variant with only an alternate code is `alias-only`: not counted as missing, never a bulk target. (Task 1)
- A variant's own SKU equal to its own barcode is not a duplicate; the same key on another variant's primary, alternate or SKU is. (Task 1)
- Cancel between chunks keeps every result so far and reports an exact `notAttempted`; running again targets only what is still missing. (Task 3)
- A server response that omits or adds ids: omitted ids become `failed`, unknown ids are ignored; a thrown chunk stops the run with partial results. (Task 3)
- Read-only roles, offline, unsupported server and empty catalog each get an explained, disabled bulk bar, never a silent no-op. (Task 6)

---

### Task 1: Coverage classification

**Files:** Create `apps/web/src/features/barcodes/coverage.ts`, `coverage.test.ts`

**Interfaces:**
- Consumes: `classifyCode(code,{weightedPlus})` (`lib/scan/classify`), `weightedPluSet(products)` (`features/barcodes/link`), `scanCodeKey` (`@storefront/domain`), `Product`/`Variant` (`api`).
- Produces:
  - `type CoverageClass = 'missing' | 'alias-only' | 'ok' | 'legacy' | 'problem' | 'duplicate'`
  - `type CoverageRow = { product: Product; variant: Variant; cls: CoverageClass; code: string | null; note?: string }`
  - `classifyCoverage(products: readonly Product[]): { rows: CoverageRow[]; counts: Record<CoverageClass, number>; total: number }` (active products only, catalog order)
  - `bulkTargets(rows: readonly CoverageRow[]): string[]` (variant ids of class `missing`)

- [ ] **Step 1: Write failing tests** (`coverage.test.ts`): no primary and no alternates → `missing`; alternates only → `alias-only` and not in `bulkTargets`; valid EAN-13 and `SF…` store code → `ok`; `20…` EAN-13 → `legacy`; bad check digit or scale-like → `problem` with a `note`; same key on two variants' primaries, or a primary equal to another variant's alternate or SKU → both rows `duplicate` with a note naming the other product; a variant whose SKU equals its own barcode → `ok`; inactive products excluded; `counts` sums to `total`; precedence `duplicate > problem > legacy > ok`.
- [ ] **Step 2: Run** `cd apps/web && pnpm vitest run src/features/barcodes/coverage.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the signatures above. One pass builds `Map<scanKey, variantId[]>` over every active variant's primary, alternates and SKU, then classifies each row (O(n); catalogs of 10 000 variants must classify in well under 100 ms, assert in a test).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): barcode coverage classification`.

### Task 2: Bulk API method (types, demo service, live adapter)

**Files:** Modify `apps/web/src/api/types.ts`, `apps/web/src/api/demo/service.ts`, `apps/web/src/api/live.ts`; Create `apps/web/src/api/bulk-generate.test.ts`

**Interfaces:**
- Produces: `type BulkBarcodeResult = { variantId: Id; status: 'generated' | 'already_has_code' | 'inactive' | 'not_found' | 'failed'; barcode?: string }` and `Api.generateVariantBarcodes(variantIds: Id[]): Promise<BulkBarcodeResult[]>` (requires `catalog:write`; 1–100 ids else a 400-style `FriendlyError`).

- [ ] **Step 1: Write failing tests** (`bulk-generate.test.ts`): demo — generates distinct `SF…` codes for code-less variants, returns `already_has_code` with the existing code and changes nothing for variants that have one, `not_found` for unknown ids, `inactive` for archived products, a second identical call generates nothing, 101 ids rejects, cashier role rejects. Live — mock `fetch`: posts `{variantIds}` to `/api/v1/variants/barcode/generate-bulk` and unwraps `data.results`; a 404, 405 or 501 response throws `StorefrontApiError` with code `UNSUPPORTED_FEATURE` and status 501.
- [ ] **Step 2: Run** `pnpm vitest run src/api/bulk-generate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the method in the demo service by reusing its single-variant generator per id (same collision check against codes, SKUs and alternates) and in `live.ts` through the same request helper the single endpoint uses, mapping those statuses to the existing unsupported-feature error.
- [ ] **Step 4: Run** the test, then `pnpm typecheck`. Expected: PASS, no errors.
- [ ] **Step 5: Commit** `feat(web): bulk barcode generation API (demo and live adapter)`.

### Task 3: Bulk runner

**Files:** Create `apps/web/src/features/barcodes/bulk.ts`, `bulk.test.ts`

**Interfaces:**
- Consumes: `BulkBarcodeResult`.
- Produces:
  - `BULK_CHUNK = 100`
  - `type BulkProgress = { done: number; total: number; generated: number }`
  - `type BulkOutcome = { results: BulkBarcodeResult[]; notAttempted: string[]; stopped: 'complete' | 'cancelled' | 'error'; error?: unknown }`
  - `runBulkGenerate(ids: readonly string[], generate: (ids: string[]) => Promise<BulkBarcodeResult[]>, opts?: { signal?: AbortSignal; onProgress?(p: BulkProgress): void; chunkSize?: number }): Promise<BulkOutcome>`
  - `summarise(o: BulkOutcome): { generated: number; alreadyHad: number; problems: { variantId: string; status: BulkBarcodeResult['status'] }[]; notAttempted: number }`

- [ ] **Step 1: Write failing tests**: 250 ids run as chunks of 100/100/50 in order and `onProgress` ends at `{done:250,total:250}`; abort between chunks → `stopped:'cancelled'`, earlier results kept, `notAttempted` lists exactly the unsent ids; a throwing chunk → `stopped:'error'`, earlier results kept, that chunk's ids plus the rest in `notAttempted`, `error` set; ids the server omitted become `failed`, unknown ids in the response are dropped; empty input returns `complete` without calling `generate`; duplicates in `ids` are sent once.
- [ ] **Step 2: Run** `pnpm vitest run src/features/barcodes/bulk.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with a sequential loop; check `signal.aborted` before each chunk; never retry automatically.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): resumable bulk barcode runner`.

### Task 4: Server request doc

**Files:** Modify `docs/handoffs/pr-b-barcode-request.md`, `docs/api-contract.md`

- [ ] **Step 1:** Append a "Bulk generation" section to the handoff with the exact endpoint, body, statuses, per-variant independence, idempotency, audit rows (one `variant.barcode.generated` per variant plus one `catalog.barcodes.bulk_generated` batch row with the count), the 100-id limit, `catalog:write`, and the web fallback behaviour. Add one pointer line under "Scanning and linking" in `docs/api-contract.md`.
- [ ] **Step 2: Commit** `docs: request a bulk barcode generation endpoint`.

### Task 5: Artwork components and styles

**Files:** Create `apps/web/src/features/barcodes/CoverageStrip.tsx`, `ShelfTagArt.tsx`, `barcodes.css`, `CoverageStrip.test.tsx`

**Interfaces:**
- Produces: `CoverageStrip({ segments, total, scan, onSelect }: { segments: { id: CoverageClass; label: string; count: number }[]; total: number; scan?: { done: number; total: number } | null; onSelect?(id: CoverageClass): void })` and `ShelfTagArt()`; `barcodeStripBars(width: number): { x: number; w: number }[]` (pure, from `encodeBarcode('SF-COVERAGE','code128').modules`).

- [ ] **Step 1: Write failing tests**: `barcodeStripBars` is deterministic, bars are non-overlapping and within `width`; strip segment widths are proportional to counts and sum to the full width (zero-count segments omitted, `total=0` renders the neutral empty strip); the strip is `role="img"` with an `aria-label` that states every count in words (the numbers never live only in the picture); each segment is a button with its label and count that calls `onSelect(id)`; with `scan` set the sweep element is present, and with `prefers-reduced-motion` mocked it is absent while the fill still reflects progress.
- [ ] **Step 2: Run** `pnpm vitest run src/features/barcodes/CoverageStrip.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** inline SVG using `currentColor` and tokens only (`--ink`, `--line-strong`, `--accent`, `--warn`, `--danger`): solid bars for `ok`, dashed outlines for `missing`/`alias-only`, `--warn` for `legacy`, `--danger` for `problem`/`duplicate`; sweep is one CSS animation on a 2 px `--accent` line, disabled under `prefers-reduced-motion`. `ShelfTagArt` is a small tag with a scan beam, decorative (`aria-hidden`). Styles in `barcodes.css` (strip, segment buttons ≥ 44 px tall, focus ring using `--focus`, dark mode via the existing token overrides).
- [ ] **Step 4: Run** tests and `pnpm typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): coverage strip and shelf-tag artwork`.

### Task 6: The Barcodes page

**Files:** Create `apps/web/src/features/barcodes/Barcodes.tsx`, `BulkDialog.tsx`, `RegisterPanel.tsx`, `Barcodes.test.tsx`; Modify `apps/web/src/state/permissions.ts` (`RouteKey` + `routePermission.barcodes = 'catalog:read'`), `apps/web/src/App.tsx` (lazy route `barcodes`), `apps/web/src/features/shell/AppShell.tsx` (nav item `{ key:'barcodes', to:'/barcodes', label:'Barcodes', icon: Barcode }` in "Manage" directly under Products)

**Interfaces:**
- Consumes: Tasks 1, 3, 5; `useCatalogResolver`, `useScanHandler`, `ScanInput`, `LinkSheet`/`useLinkPrompt`, `useLabelHandoff`-style router state (`navigate('/labels',{state:{variantIds}})`, cap 200 with the same notice), `api.generateVariantBarcode`, `api.generateVariantBarcodes`.
- Produces: `Barcodes()` page; `BulkDialog({ targets, onClose })`.

- [ ] **Step 1: Write failing tests** (`Barcodes.test.tsx`, mocked session like `Labels.test.tsx`): headline reads "N of M variants have a barcode."; strip segments filter the table; table is paginated at 50; per-row Generate calls the single endpoint and refreshes; Upgrade appears only for legacy codes; Print label navigates to `/labels` with that id; bulk bar says "Generate store codes for N variants", opens a confirm dialog naming N, runs, shows live progress text, supports Cancel, then a summary (generated / already had a code / needs attention with reasons) and "Print labels for these N"; bulk is disabled with a stated reason when: nothing to generate, offline, no `catalog:write` (and then no Generate/Upgrade buttons at all), server answers `UNSUPPORTED_FEATURE` ("Bulk generation needs a server update. You can still generate codes one at a time."); register box: a known code shows the owning product with "Open product", an unknown code opens the link sheet for writers and says "Ask a manager to link it" otherwise, linked codes tally "N linked this session"; empty catalog shows `ShelfTagArt` with "Add products first".
- [ ] **Step 2: Run** `pnpm vitest run src/features/barcodes/Barcodes.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the page from the wireframe above. Progress is a `role="status"` region announced at start, each 25 % and the end; chunk errors keep the dialog open with the partial summary and a "Continue" that re-runs only the remaining targets; on close invalidate `['products']` and `['catalog']`. Add the sidebar item and route; extend `permissions` tests.
- [ ] **Step 4: Run** the test, `pnpm typecheck`, and the existing `AppShell`/permissions tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Barcodes page with bulk generation and registration`.

### Task 7: Trim Labels to printing

**Files:** Modify `apps/web/src/features/labels/Labels.tsx`, `Labels.test.tsx`

- [ ] **Step 1: Update tests first** (watch them fail): no "Link mode" tab and no per-row "Generate store code"; the "No barcode" filter remains and a banner "Some variants have no barcode. Generate store codes on the Barcodes page." links to `/barcodes`; a scan of an unknown code shows a toast with a "Open Barcodes" action instead of opening the sheet; known-code scans still add a copy; existing handoff tests unchanged.
- [ ] **Step 2: Run** `pnpm vitest run src/features/labels`. Expected: FAIL.
- [ ] **Step 3: Implement** by deleting the Link mode panel, `linked` state and the row Generate button, adding the banner and toast action.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(web): Labels is for printing; linking and generating live on Barcodes`.

### Task 8: End-to-end, accessibility and visual checks

**Files:** Create `apps/web/e2e/barcodes-page.spec.ts`; Modify `apps/web/e2e/barcode-linking.spec.ts`, `apps/web/e2e/images-purchasing.spec.ts`, `apps/web/e2e/responsive-a11y.spec.ts` (+`/barcodes`)

- [ ] **Step 1: Write the specs** (demo mode): sidebar "Barcodes" link opens the page; bulk generate end-to-end shows the summary and the code-less filter empties; "Print labels for these N" lands on `/labels` with the queue filled; `/barcodes` and the bulk dialog pass axe with the DEMO banner visible; phone (390), tablet (768) and desktop widths have no horizontal scroll; the strip is keyboard reachable; reduced-motion has no sweep. Move the Link-mode tests from `barcode-linking.spec.ts` to the Barcodes page and assert `/labels` has no Link mode.
- [ ] **Step 2: Run** `cd apps/web && PW_CHROMIUM_PATH=/opt/pw-browsers/chromium CI=1 pnpm exec playwright test e2e/barcodes-page.spec.ts e2e/barcode-linking.spec.ts --reporter=line`. Expected: PASS.
- [ ] **Step 3: Visual review.** Capture light and dark at 390, 768 and 1366 px with `SCREENSHOTS=1`, read them, and fix overlap, contrast or crowding before continuing.
- [ ] **Step 4: Commit** `test(web): barcodes page e2e, axe and responsive checks`.

### Task 9: Whole-branch verification

- [ ] **Step 1:** Run `pnpm typecheck && pnpm test && pnpm build`, then the full Playwright suite. Expected: all pass.
- [ ] **Step 2:** Update PR #72's title and body to describe the implementation (summary, ownership, validation, commerce, remaining risks incl. the PR-A dependency), push, wait for CI green.
