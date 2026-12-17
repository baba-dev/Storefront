# Progressive register catalog loading — short design

Status: approved by owner in conversation (2026-12-16). Frontend-only (apps/web). No migration, no API or contract change.

## Intent
`loadCatalog` (apps/web/src/features/register/catalog.ts) downloads every 100-row bootstrap page sequentially before the register can render or the offline cache is written. A 20k-variant store waits 200+ round trips before the first sale. Cashiers should start selling after the first page while the rest loads safely in the background.

## Goals
- Register is usable after the first page; a quiet "Loading full catalog…" indicator shows progress.
- Remaining pages load in the background (small bounded concurrency is not possible with cursor paging, so pages stay sequential but off the critical path); the product grid grows as pages arrive.
- A barcode/SKU scan for an item not yet loaded falls back to the existing server search (`useRemoteCatalog` path) instead of reporting "not found".
- Benchmark script (1k / 10k / 50k variants) and tests: unit (loader), Playwright (scan while loading).

## Non-goals
- No server/API/contract changes; no change to checkout, quotes, stock or payment logic.
- No claim of a performance SLO; benchmark reports measurements only.

## Anti-goals (failure even if it "works")
- Never replace a complete offline cache with a partial one. Cache is replaced only after the full page sequence succeeds (existing rule).
- Never present a partial catalog as complete; a mid-load failure keeps the register on loaded rows plus the old cache and shows a retry notice.
- Never sell from an unverified price: the Worker's signed quote remains authoritative.

## Approaches considered
1. **Progressive in-memory fill + atomic cache replace at end (chosen).** Smallest change, preserves the existing safety rule.
2. Write pages to IndexedDB incrementally. Rejected: risks a partial cache being read after a crash.
3. Server-side search only, no full catalog. Rejected: breaks offline use.

## Decisions
- Loader becomes an async generator/progress callback emitting partial snapshots; `useCatalog` exposes `{items, loading: 'first'|'rest'|'done'|'failed', progress}`.
- Scan miss while `loading==='rest'` triggers server lookup by scanned code, merging a hit into the visible grid (never into the cache).
- Existing 5000-page loop guard and cursor-repeat guard are kept.
