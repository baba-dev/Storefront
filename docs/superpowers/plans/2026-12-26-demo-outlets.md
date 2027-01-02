# Demo Outlets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Five seeded, deterministic, browser-only demo shops (toys, grocers, mall, pharmacy, electronics) behind a `/demo` picker with deep links, a "Try this" checklist and Reset.

**Architecture:** Each outlet is a `DemoProfile` module that builds a seed (catalog, stock, serials, batches, bundles and a seeded-PRNG order history anchored to `now`). The existing in-memory demo service (`api/demo/service.ts`) loads a profile by slug via dynamic import; nothing leaves the browser. The current generic demo becomes an unlisted `classic` profile so existing tests keep working.

**Tech Stack:** React/Vite, vitest, Playwright, `@storefront/domain` (`quoteSale`, `formatOrderNumber`, `fiscalYearCode`).

**Spec:** `docs/superpowers/specs/2026-12-26-demo-outlets-design.md`

## Global Constraints
- Work only in `apps/web/**`, `packages/ui/**`, docs. No edits to `apps/api`, `packages/db`, `packages/domain`, `packages/contracts`.
- Money is integer minor units; currency INR. Weighted items use `quantityScale: 1000` (grams) per the demo service.
- Order counts exactly: toys 214, grocers 342, mall 419, pharmacy 204, electronics 136.
- Demo banner, `[DEMO]` title, `data-mode="demo"` and "DEMO — NOT A REAL SALE" receipts apply to every profile; every org name ends with "(sample)".
- Deterministic: same `now` (UTC day) gives identical data. No `Math.random`/`crypto.randomUUID` inside profile builders.
- Service rules the data must respect: weighted variants cannot be batch- or serial-tracked; bundle components must be plain stock-tracked variants; bundle variants have `trackStock:false`; serial and batch tracking cannot be combined; batch quantity sum per variant/store ≤ on-hand; serial count per variant/store ≤ on-hand.
- Code-split: profiles load only by dynamic import after an explicit user action. Test commands run from `apps/web`: `pnpm vitest run <file>`, `pnpm e2e <spec>`.
- Commit on the current branch `claude/admiring-mayer-r3hrvd` (overrides the branch named in CLAUDE.md).

## Review Focus
- Seeded state too big for `sessionStorage` (419 orders): demo must still load and work when `save()` throws. Test in Task 2; seed size budget in Task 1.
- Unknown slug `/demo/nope`: friendly "shop not found" with link to the picker, no blank screen. Task 8.
- Opening a second shop in the same tab: no orders, cart or stock from the first shop remain. Task 2 and Task 8.
- Date drift: built with `now` in 2026 and 2031, "expired" stays expired and "near-expiry" stays within 30 days. Task 6.
- Visiting `/demo/<slug>` while signed into a real (live) account: must not replace or touch the live session; show a notice to sign out first. Task 8.

---

### Task 1: Profile primitives and order generator

**Files:**
- Create: `apps/web/src/api/demo/profiles/types.ts`, `rng.ts`, `orders.ts`, `rng.test.ts`, `orders.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  - `type DemoSlug = 'toys'|'grocers'|'mall'|'pharmacy'|'electronics'|'classic'`
  - `type DemoSeed = { org: Organization; stores: Store[]; registers: Register[]; team: TeamMember[]; categories: Category[]; products: Product[]; inventory: InventoryItem[]; customers: Customer[]; orders: Order[]; serialItems: SerialItem[]; inventoryBatches: InventoryBatch[]; bundles: BundleDefinition[] }`
  - `type DemoProfile = { slug: DemoSlug; checklist: string[]; build(now: Date): DemoSeed }`
- Produces (`rng.ts`): `mulberry32(seed: number): Rng` where `Rng = { next(): number; int(min: number, max: number): number; pick<T>(xs: readonly T[]): T; weighted<T>(xs: readonly [T, number][]): T; id(): string }` (`id()` returns a UUID-shaped string from the stream).
- Produces (`orders.ts`): `generateOrders(o: { rng: Rng; now: Date; count: number; days: number; stores: Store[]; registers: Register[]; products: Product[]; customers: Customer[]; cashiers: string[]; orgCurrency: string; tenderMix: [TenderMethod[], number][]; basket: (rng: Rng) => { variantId: string; quantity: number; serialItemIds?: string[] }[] }): Order[]` returning exactly `count` orders, newest first, createdAt spread over the last `days` days (weekends heavier), totals computed with `quoteSale`, numbers from `formatOrderNumber(fiscalYearCode(...), storeCode, seq)`, split tenders when the chosen mix has more than one method (amounts sum to `totalMinor`).

- [ ] **Step 1: Failing tests.** `rng.test.ts`: `mulberry32(1)` twice yields identical 100-value sequences; `int(3,5)` stays within bounds over 1,000 draws; `id()` matches `/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`. `orders.test.ts`: with a 3-product fixture and `count: 50` expect length 50, identical output for two runs with the same seed, all `createdAt` within `[now-days, now]`, every order `totalMinor === sum(payments.amountMinor)`, `subtotalMinor` equals line sums, unique `id` and `number`, and with `tenderMix [[['cash','manual_upi'],1]]` every order has 2 payments.
- [ ] **Step 2:** Run `pnpm vitest run src/api/demo/profiles` → FAIL (modules missing).
- [ ] **Step 3:** Implement the three modules as specified; mulberry32 for the PRNG; per-order line pricing through `quoteSale` with a `SaleVariant` map built from `products`.
- [ ] **Step 4:** Run the same command → PASS.
- [ ] **Step 5:** `git add apps/web/src/api/demo/profiles && git commit -m "feat(web): demo profile types, seeded rng and order generator"`

### Task 2: Service loads profiles; `classic` profile

**Files:**
- Create: `apps/web/src/api/demo/profiles/classic.ts`, `index.ts`, `meta.ts`, `profiles.test.ts`
- Modify: `apps/web/src/api/demo/service.ts`, `apps/web/src/api/demo/seed.ts` (only if needed to export pieces)
- Test: `apps/web/src/api/demo/profile-loading.test.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces:
  - `meta.ts`: `DEMO_META: { slug: Exclude<DemoSlug,'classic'>; name: string; tagline: string; orders: number; highlights: string[] }[]` (static, no heavy imports; names/orders/highlights from the spec table).
  - `index.ts`: `loadDemoProfile(slug: DemoSlug): Promise<DemoProfile>` (dynamic `import()` per slug), `isDemoSlug(s: string): s is DemoSlug`.
  - `service.ts`: `demoControls.loadProfile(slug: DemoSlug): Promise<void>`, `demoControls.reset()` re-seeds the active profile (default `classic`), `demoControls.profileSlug(): DemoSlug`. `DB` gains `profileSlug: DemoSlug`.

- [ ] **Step 1: Failing tests** (`profile-loading.test.ts`): after `loadProfile('classic')` `me().organization.name` is `Demo Retail Co. (sample)` and products match today's seed; `reset()` after a checkout restores the seeded order count; `loadProfile` twice with different slugs leaves no orders/inventory/cart state from the first (use `classic` then a stub profile registered in the test); with `sessionStorage.setItem` mocked to throw, `loadProfile` and a read call still succeed. `profiles.test.ts`: `isDemoSlug('toys')` true, `isDemoSlug('nope')` false; `DEMO_META` has 5 entries with the spec's order counts.
- [ ] **Step 2:** Run both files → FAIL.
- [ ] **Step 3:** Build `classic.ts` from the existing seed (empty `serialItems/inventoryBatches/bundles/orders`, same checklist-free defaults). Change `fresh()` to `fresh(seed, slug)`; replace the hardcoded `DEMO_IDS.storeMain` uses in `sellOutside` and `firstSingleUnitVariant` with `db.stores[0].id`. Keep `KEY`; add `profileSlug` to persisted db and restore it in `load()`.
- [ ] **Step 4:** Run those files plus the existing demo tests: `pnpm vitest run src/api` → all PASS.
- [ ] **Step 5:** Commit `feat(web): demo service loads seeded profiles`.

### Task 3: Tinker Town Toys (214 orders)

**Files:** Create `profiles/toys.ts`, `profiles/toys.test.ts`; register in `profiles/index.ts`.

Content: org "Tinker Town Toys (sample)", 1 store, 1–2 registers, ~30 products across Building sets, Plush, Games, Party; **service item "Gift wrapping"** (`trackStock:false`, ₹49); **≥3 bundles** (e.g. "Birthday party kit", "Starter science kit", "Bedtime story set") with 2–4 components each; customers/staff in INR; tender mix mostly cash/UPI/card. Checklist: scan a bundle SKU, add gift wrapping, return a bundle.

- [ ] **Step 1: Failing test:** `build(new Date('2026-12-26'))` → `orders.length === 214`; `bundles.length >= 3` and each bundle variant has `isBundle:true` and components all stock-tracked; a variant named "Gift wrapping" exists with `trackStock === false`; at least 20 orders contain a bundle line; org name ends with `(sample)`; checklist has 3 entries; `JSON.stringify(seed).length < 1_200_000`.
- [ ] **Step 2:** Run `pnpm vitest run src/api/demo/profiles/toys.test.ts` → FAIL.
- [ ] **Step 3:** Implement `toysProfile: DemoProfile` with `generateOrders`; baskets mix bundles and gift wrapping lines.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(web): Tinker Town Toys demo profile`.

### Task 4: Green Basket Grocers (342 orders)

**Files:** Create `profiles/grocers.ts`, `profiles/grocers.test.ts`; register.

Content: ~40 SKUs; **≥8 weighted produce variants** (kg, grams scale, `quantityStep` 50, unique 5-digit `scalePlu`, `barcode` null) and packaged goods; **exactly 11 `inventoryBatches`** on packaged perishables (dairy, bread, eggs) only (weighted items cannot be batch-tracked), expiries from 2 days to 40 days out, `batchTracking:true` on those variants. Checklist: scan a scale label `2…` EAN, sell 0.75 kg, check expiry batches.

- [ ] **Step 1: Failing test:** 342 orders; `inventoryBatches.length === 11`; every batch's variant has `batchTracking` and is not weighted; batch quantity sums ≤ on-hand per variant; ≥8 weighted variants with `quantityScale 1000`; weighted order lines have `quantity % quantityStep === 0`; a generated EAN-13 for a weighted variant passes the demo `findVariantByCode` (call through `demoControls.loadProfile('grocers')` then `demoApi.findVariantByCode`).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(web): Green Basket Grocers demo profile`.

### Task 5: Orchid Square Mall (419 orders, 3 stores)

**Files:** Create `profiles/mall.ts`, `profiles/mall.test.ts`; register.

Content: org "Orchid Square Mall (sample)"; **3 stores** (e.g. Fashion, Food Court kiosk, Beauty) with 1–2 registers each; ~30 products; stock rows for every store; order history spread across all three stores (each ≥ 80 orders); tender mix with **≥25% of orders using 2 tenders** (cash + UPI, UPI + card). Checklist: switch store, take a split payment, compare store sales in Reports.

- [ ] **Step 1: Failing test:** 419 orders; `stores.length === 3`; each store has ≥80 orders and ≥1 register; ≥25% of orders have `payments.length === 2` and payments sum to total; inventory exists for each (store, tracked variant).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(web): Orchid Square Mall demo profile`.

### Task 6: CareWell Pharmacy (204 orders, 29 batches)

**Files:** Create `profiles/pharmacy.ts`, `profiles/pharmacy.test.ts`; register.

Content: ~25 medicines/health items; **exactly 29 `inventoryBatches`**, of which **exactly one expired** (`expiryAt` before `now`, `status:'quarantined'`) and **exactly one near-expiry** (within 30 days after `now`), the rest 90+ days out; expiry dates computed from `now`. Checklist: open Batches, notice the expired lot is blocked, sell from the near-expiry lot first.

- [ ] **Step 1: Failing test:** 204 orders; 29 batches; with `now` = 2026-12-26 and again with `now` = 2031-06-01 exactly one batch has expiry `< now` and exactly one has expiry in `[now, now+30d]`; all batch variants have `batchTracking`; quantity sums ≤ on-hand.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(web): CareWell Pharmacy demo profile`.

### Task 7: Circuit City Electronics (136 orders, 289 serials)

**Files:** Create `profiles/electronics.ts`, `profiles/electronics.test.ts`; register.

Content: ~20 products (phones `kind:'imei'` with 15-digit Luhn-valid IMEIs, laptops/TVs/earbuds `kind:'serial'`), `trackingMode:'serial'`, **exactly 289 `serialItems`** in total (in-stock, plus sold units linked to generated orders with `soldOrderId`, `soldAt`, `warrantyExpiresAt`), `warrantyMonths` 12–24; **≥1 bundle** (e.g. "Phone + case + charger") whose components are non-serial accessories; sold-serial order lines carry `serials` snapshots. Checklist: scan an IMEI, check warranty on a sold unit, sell the bundle.

- [ ] **Step 1: Failing test:** 136 orders; `serialItems.length === 289`; all IMEIs pass Luhn and are unique across serials; every `sold` serial references an existing order whose line lists it; serial count per variant/store ≤ on-hand; ≥1 bundle; every serial has `warrantyMonths > 0`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (generate serials first, baskets draw `serialItemIds` from the in-stock pool). **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(web): Circuit City Electronics demo profile`.

### Task 8: Picker, deep links, session wiring

**Files:**
- Create: `apps/web/src/features/auth/DemoPicker.tsx`, `DemoPicker.test.tsx`
- Modify: `apps/web/src/state/session.tsx`, `apps/web/src/App.tsx`, `apps/web/src/features/auth/Auth.tsx`, `apps/web/e2e/helpers.ts`

**Interfaces:**
- Consumes: `DEMO_META`, `isDemoSlug` (Task 2); `demoControls.loadProfile`.
- Produces: `enterDemo(slug?: DemoSlug)` on the session (default `'classic'`, calls `loadProfile` before `demo.me()`); `DemoPicker` (route `/demo`) and `DemoEntry` route element (`/demo/:slug`).

- [ ] **Step 1: Failing tests** (`DemoPicker.test.tsx`, Testing Library with a mocked session): picker renders 5 links named "Open <outlet name>" with each highlight text and order count, none for `classic`; keyboard Tab reaches each; when session `mode==='live'` and authenticated it renders the notice "Sign out of your account to try the demo" and no links. `/demo/nope` renders "That demo shop doesn't exist" with a link to `/demo`; `/demo/toys` calls `enterDemo('toys')` once and navigates to `/pos`; entering `toys` after `grocers` calls `enterDemo` again (no stale state).
- [ ] **Step 2:** Run `pnpm vitest run src/features/auth/DemoPicker.test.tsx` → FAIL.
- [ ] **Step 3:** Implement; replace the `/demo` redirect route in `App.tsx` (keep redirect to `/pos` when already in demo mode); make the sign-in "Explore the demo" button and the service-unavailable "Explore the demo instead" button navigate to `/demo`; change e2e helper `enterDemo(page)` to `page.goto('/demo/classic')` then await the banner. Style with existing Warm Minimal tokens and `packages/ui` `Panel`/`Button`; works in dark mode and at mobile width.
- [ ] **Step 4:** Run picker tests and `pnpm vitest run` → PASS.
- [ ] **Step 5:** Commit `feat(web): demo picker and /demo/:slug deep links`.

### Task 9: "Try this" checklist and Reset in the demo banner

**Files:** Create `apps/web/src/features/shell/DemoGuide.tsx`, `DemoGuide.test.tsx`; modify `AppShell.tsx` (`DemoBanner`), `profiles/index.ts` if checklist access is needed.

**Interfaces:** Consumes `demoControls.profileSlug()`, `loadDemoProfile(slug).checklist`, `demoControls.reset()`. Produces `DemoGuide` (button "Try this" in the banner opening a dialog listing the checklist, a "Reset demo shop" button, and "Switch demo shop" link to `/demo`).

- [ ] **Step 1: Failing tests:** dialog lists the active profile's checklist; Reset calls `demoControls.reset()` then invalidates queries and shows a toast "Demo shop reset"; the banner text "DEMO MODE — sample data only" and "Exit demo" remain; dialog is keyboard-operable and focus returns to the trigger on close.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement using the dialog primitive already used by `PayDialog`; "Switch demo shop" calls `signOut({discardUnsynced:true})` then navigates to `/demo`. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(web): demo guide checklist and reset`.

### Task 10: End-to-end coverage and docs

**Files:** Create `apps/web/e2e/demo-outlets.spec.ts`; modify `README.md` (short "Demo shops" section).

- [ ] **Step 1: Write the spec.** For each of the 5 slugs: `goto('/demo/<slug>')`, banner visible, title starts `[DEMO]`, Orders page total count equals the spec number (use the orders list summary or Reports order count). Highlights: toys — scan a bundle SKU and sell with gift wrapping, receipt shows "DEMO — NOT A REAL SALE"; grocers — scan a scale EAN, cart shows weight line; mall — switch to second store and pay with a split tender; pharmacy — Batches view shows 29 batches with one "Expired" and one "Expiring" badge; electronics — scan an in-stock IMEI, line shows warranty. Plus: picker lists 5 cards and is axe-clean/keyboard-reachable following `responsive-a11y.spec.ts`; opening grocers after toys shows no toy products; Reset restores the order count after a sale; live-signed-in visitor sees the sign-out notice (mock `/api/v1/auth/me` as the existing `live-mode.spec.ts` does).
- [ ] **Step 2:** Run `pnpm e2e e2e/demo-outlets.spec.ts` → FAIL where UI labels differ; adjust selectors (not product behavior) until the real UI is matched.
- [ ] **Step 3:** Run `pnpm e2e e2e/demo-register.spec.ts e2e/demo-outlets.spec.ts` → PASS.
- [ ] **Step 4:** Add README section: URLs `/demo`, `/demo/<slug>`, what each shop shows, "browser-only, resettable".
- [ ] **Step 5:** From repo root run `pnpm typecheck && pnpm test && pnpm build` → all green; commit `test(web): e2e for five demo outlets; docs`.
