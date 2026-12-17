# Progressive Register Catalog Loading Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The register opens after the first bootstrap page while the rest of the catalog loads in the background, without ever replacing a complete offline cache with a partial one.

**Architecture:** Extract page accumulation into a pure async generator (`streamCatalogPages`). `useCatalog`'s query resolves after page 1 with `complete:false`, then a guarded background loop pushes growing snapshots into the query cache via `setQueryData`; only after the last page does it call `replaceCatalogCache`. Register shows a status line while incomplete and a retry banner on failure.

**Tech Stack:** React 18, TanStack Query, Dexie (IndexedDB), Vitest (unit), Playwright (`e2e/` mocked edge).

**Spec:** `docs/superpowers/specs/2026-12-16-progressive-catalog-design.md`

## Global Constraints

- Frontend only: edit `apps/web/**`; no migrations, API routes or `packages/contracts` changes.
- Page size stays `limit:100`; cursor-repeat guard and 5000-page cap are kept (`CATALOG_PAGINATION_FAILED`, 503).
- `replaceCatalogCache` is called only after the final page succeeds. A partial snapshot is never written to IndexedDB.
- Prices/stock shown are provisional; checkout quote stays authoritative. No change to cart, quote or payment code.
- Do not claim a performance SLO; the benchmark only reports measurements.
- Existing behavior kept: online scan miss falls back to `api.findVariantByCode` (Register.tsx `handleCode`).

## Review Focus

- Scope switch (store/org) mid-load: the old load must stop writing into the new scope's query data or cache.
- Two overlapping loads for one scope (refetch on focus, retry click): only the newest may write.
- Failure on page N>1: register keeps loaded rows, merges old cache rows not yet loaded, shows retry, never marks complete.
- Offline (or server error) scan that misses while incomplete: message says the catalog is still loading, not "No product found".
- Empty catalog (zero pages of products) resolves as complete immediately.

---

### Task 1: Page stream and merge helper

**Files:**
- Create: `apps/web/src/features/register/catalog-loader.ts`
- Test: `apps/web/src/features/register/catalog-loader.test.ts`

**Interfaces:**
- Consumes: `Product` from `../../api`; `StorefrontApiError` from `../../lib/api`.
- Produces:
  - `type BootstrapPage = { products: Product[]; nextCursor?: string | null }`
  - `type CatalogSnapshot = { products: Product[]; pages: number; done: boolean }`
  - `streamCatalogPages(fetchPage: (cursor?: string) => Promise<BootstrapPage>, maxPages?: number): AsyncGenerator<CatalogSnapshot>` — yields after every page; `products` is the merged, name-sorted list (variants of a repeated product id are unioned by variant id, same rule as today's `loadCatalog`); last yield has `done:true`; throws `StorefrontApiError('CATALOG_PAGINATION_FAILED', …, 503)` on a repeated cursor or more than `maxPages` (default 5000) pages.

- [ ] **Step 1: Write failing tests** in `catalog-loader.test.ts`: (a) three pages yield 3 snapshots, `pages` 1..3, only the last `done:true`; (b) a product split across two pages yields one product with the union of variants; (c) repeated cursor rejects with code `CATALOG_PAGINATION_FAILED`; (d) a single empty page yields exactly one snapshot with `products:[]`, `done:true`; (e) a `fetchPage` rejection on page 2 propagates after page 1 was already yielded.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- catalog-loader` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `streamCatalogPages` and `BootstrapPage`/`CatalogSnapshot` in `catalog-loader.ts`, porting the merge/sort and guard logic from `loadCatalog` in `catalog.ts`.
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `git add apps/web/src/features/register/catalog-loader*.ts && git commit -m "feat(register): page stream for progressive catalog loading"`.

### Task 2: Progressive `useCatalog` with guarded background load

**Files:**
- Modify: `apps/web/src/features/register/catalog.ts` (`CatalogResult`, `loadCatalog`, `useCatalog`)
- Test: `apps/web/src/features/register/catalog.test.tsx` (new, Vitest + `@testing-library/react` if already used by `components.test.tsx`; otherwise test the exported helper below directly)

**Interfaces:**
- Consumes: `streamCatalogPages`, `BootstrapPage` (Task 1); `replaceCatalogCache`, `readCatalogCache` (`../../lib/offline-db`).
- Produces:
  - `CatalogResult` gains `complete: boolean` and `loadError: string | null` (existing `items`, `fromCache`, `cachedAt` unchanged).
  - `cacheRowToSellable(row: CatalogCacheRecord): Sellable` — extracted from the inline offline mapping in `loadCatalog`, reused by both fallbacks.
  - `startBackgroundLoad(args: { scopeKey: string; isCurrent: () => boolean; stream: AsyncGenerator<CatalogSnapshot>; publish: (r: CatalogResult) => void; persist: (items: Sellable[]) => Promise<void>; readFallback: () => Promise<Sellable[]>; toItems: (p: Product[]) => Sellable[] }): Promise<void>` — a module-level `Map<string, number>` token per scope key; starting a load bumps the token and stale loads stop publishing/persisting. On each snapshot calls `publish({items, complete:snap.done, loadError:null, fromCache:false, cachedAt:null})`; on `done` calls `persist(items)` once; on error publishes loaded rows ∪ `readFallback()` rows not already loaded (loaded wins by `variantId`) with `complete:false`, `loadError` set, `fromCache:true` only when a fallback row was added.
- `useCatalog` queryFn: take the first snapshot, return it as the query result, then `void startBackgroundLoad(...)` with `publish = r => queryClient.setQueryData(queryKey, r)`. If the first page itself fails recoverably (status 0 or ≥500), keep today's behavior: return the cache fallback with `complete:true`, `fromCache:true`, `loadError:null`; non-recoverable errors still throw. Expose a `retry` via the existing `refetch`.

- [ ] **Step 1: Write failing tests** for `startBackgroundLoad` using a fake stream: (a) `persist` is not called after snapshot 1 of 3 and is called exactly once after the last with the full item list; (b) a second `startBackgroundLoad` for the same `scopeKey` makes the first stop publishing (its remaining snapshots never reach `publish`); (c) stream error on page 2 publishes `complete:false`, a non-null `loadError`, loaded rows plus cache-only rows, and never calls `persist`; (d) when `isCurrent()` turns false mid-load, nothing further is published or persisted.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- catalog` — expect FAIL.
- [ ] **Step 3: Implement** `cacheRowToSellable`, `startBackgroundLoad`, new `CatalogResult` fields and the `useCatalog` wiring (get `queryClient` via `useQueryClient`; `isCurrent` compares the scope key captured at start with the latest token).
- [ ] **Step 4: Run** tests plus `pnpm --filter @storefront/web typecheck` — expect PASS / no errors (fix `CatalogResult` consumers in `ExchangeDialog.tsx` if the type change breaks them).
- [ ] **Step 5: Commit** `feat(register): open register after first catalog page and load the rest in the background`.

### Task 3: Register status line, retry and scan messaging

**Files:**
- Modify: `apps/web/src/features/register/Register.tsx` (near the existing `catalogQ.data?.fromCache` banner and `handleCode`)
- Test: `apps/web/src/features/register/components.test.tsx` (add cases) or a new `RegisterCatalogStatus.test.tsx` if the component is extracted

**Interfaces:**
- Consumes: `catalogQ.data.complete`, `catalogQ.data.loadError`, `catalogQ.refetch` (Task 2).
- Produces: `CatalogLoadStatus` component `({complete, loadError, count, onRetry}: {complete:boolean; loadError:string|null; count:number; onRetry:()=>void}) => JSX` rendering: nothing when `complete`; otherwise `<div role="status">Loading full catalog… {count} products</div>`; with `loadError`, a warn `Banner` titled "Catalog is incomplete." containing a `Retry` button.
- In `handleCode`, when no hit, offline or lookup unavailable, and `catalogQ.data?.complete === false`, toast and announce `Catalog is still loading — rescan in a moment.` instead of `No product found for “{code}”.`

- [ ] **Step 1: Write failing tests**: `CatalogLoadStatus` renders nothing when complete; shows the count with `role="status"` while loading; shows a Retry button that calls `onRetry` on error; (axe-clean per the existing a11y pattern in `components.test.tsx`, if present).
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- components` — expect FAIL.
- [ ] **Step 3: Implement** `CatalogLoadStatus`, mount it above the categories row in `Register.tsx`, and add the scan-miss message branch.
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `feat(register): catalog loading status, retry and honest scan-miss message`.

### Task 4: Playwright coverage with a paged, slow mock

**Files:**
- Modify: `apps/web/e2e/fixtures/mock-api.ts` (`MockOptions`, `/pos/bootstrap` paged branch)
- Create: `apps/web/e2e/progressive-catalog.spec.ts`

**Interfaces:**
- Produces: `MockOptions` gains `bootstrapPageSize?: number` and `bootstrapPageDelayMs?: number`. In the `paged=1` branch honor `limit`/`cursor` (cursor = index of the next product as a string; `nextCursor:null` on the last page) and delay responses for cursors after the first by `bootstrapPageDelayMs`. Add a way to seed N products (extend the existing `addProduct` use, e.g. `opts.extraProducts?: number`).

- [ ] **Step 1: Write failing spec** `progressive-catalog.spec.ts`: sign in live with `hasOrg`, 250 products, page size 100, later pages delayed 1500 ms. Assertions: (a) register grid shows the first product and the "Loading full catalog…" status before the delayed pages resolve; (b) status disappears and the last product becomes searchable after load; (c) with later pages made to fail (add `bootstrapFailAfterPages?: number` returning 503), the "Catalog is incomplete." banner with Retry appears and the register stays usable; (d) scanning a barcode of a product not yet loaded adds it to the cart through the existing online lookup (mock must serve `/variants?barcode=`; reuse the existing handler).
- [ ] **Step 2: Run** `pnpm --filter @storefront/web e2e -- progressive-catalog --trace off` — expect FAIL.
- [ ] **Step 3: Implement** the mock options so the spec passes without changing production code.
- [ ] **Step 4: Run** the spec, then the whole `pnpm --filter @storefront/web e2e --trace off` — expect all PASS (existing live-mode and offline specs unaffected).
- [ ] **Step 5: Commit** `test(register): e2e for progressive catalog loading and partial failure`.

### Task 5: Benchmark and docs

**Files:**
- Create: `apps/web/src/features/register/catalog-loader.bench.test.ts`
- Modify: `apps/web/package.json` (script `bench:catalog`), `docs/operations/phase-m-delivery.md` (append a short "Progressive warmup" note)

**Interfaces:**
- Consumes: `streamCatalogPages` (Task 1).
- Produces: a test that is skipped unless `BENCH=1`; for 1,000 / 10,000 / 50,000 variants (100 per page) with a simulated 40 ms per-request latency it prints a table: time to first snapshot, time to done, page count. Script `bench:catalog` = `BENCH=1 vitest run src/features/register/catalog-loader.bench.test.ts`.

- [ ] **Step 1: Write the bench test** (skipped without `BENCH=1`; asserts only that `done` is reached and first snapshot precedes completion).
- [ ] **Step 2: Run** `pnpm --filter @storefront/web bench:catalog` — expect a printed table and PASS; record the numbers in the docs note as measurements for the simulated 40 ms latency only, with no SLO claim.
- [ ] **Step 3: Update docs** note: register opens after page 1; cache replaced only after the last page; remaining gaps (real-device and real-network measurement, 50k+ catalogs, background-tab throttling).
- [ ] **Step 4: Run full gate** `pnpm typecheck && pnpm test && pnpm build` from the repo root — expect all PASS.
- [ ] **Step 5: Commit** `docs(register): progressive catalog benchmark and rollout notes`.
