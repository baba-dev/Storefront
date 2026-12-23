# Barcode Linking, Camera Scanning and Labels Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a shop tie every physical unit to one catalog entry, by linking manufacturer barcodes or generating its own, from any page, with a keyboard scanner or a phone/tablet camera.

**Architecture:** Pure helpers (`normaliseScan`, `classifyCode`, `generateStoreCode`, `resolveScan`) feed a `ScanProvider` in the app shell. The provider owns the wedge and camera sources and a handler stack that pages register into. One `LinkSheet` links unknown codes everywhere. Labels become the `/labels` route and the product form gets a `VariantBarcodeField`. Server-owned changes are a contract request to PR-A, not implemented here.

**Tech Stack:** React 18 + TypeScript, zustand (already used), react-router 7, Vitest (`apps/web`), Playwright (`apps/web/e2e`), `@storefront/ui`, one new dep: `zxing-wasm` (lazy camera fallback).

**Spec:** `docs/superpowers/specs/2026-12-21-barcode-linking-design.md`

## Global Constraints

- Branch `claude/modest-planck-2hsqrb`. Primary files `apps/web/**`, `packages/ui/**`. Never edit `apps/api/**`, `packages/domain/**`, `packages/db/**`, `packages/contracts/**` or migrations (PR-A owns them); report needs in `docs/handoffs/pr-b-barcode-request.md`.
- A code is 1–80 printable ASCII characters, trimmed; never altered beyond noise stripping (control chars and a leading AIM identifier `]X0`-style `]` + letter + digit).
- Identity key is the existing `scanCodeKey` (lowercase; UPC-A equals zero-prefixed EAN-13; nothing else merged). A variant has one main code and at most 20 alternates.
- Store code format: `SF` + 8 Crockford-base32 chars (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`) + 1 Luhn mod-32 check char; random from `crypto.getRandomValues`, rejection-sampled (no modulo bias).
- Scan resolution order: local index, then server serial lookup, then exact code lookup, then scale-label lookup (only after the exact lookup missed and the code is a valid EAN-13 starting `2`).
- Wedge heuristics unchanged: keys at most 80 ms apart, Enter terminates, minimum length 4. Camera: loop about every 100 ms, two identical consecutive reads to confirm, central 80% region, same code re-armed after 1500 ms, tracks stopped on close, route change, tab hidden and unmount. Frames never leave the device.
- Linking, generating and creating need `catalog:write` and an online live session; offline disables them with an explanation. Cashiers never write the catalog. No local fake state for catalog writes in live mode; demo mode uses the labelled demo service.
- Never interrupt a sale: the register shows a toast, never a modal, for an unknown code.
- Label batch limit 200, picker page size 50, duplicate-check debounce 300 ms. Print stays at actual size via the existing `.sf-l2-print` portal CSS.
- Accessibility: keyboard operable, status never colour-only, touch targets at least 44 px, live-region announcement for every scan result, true dark mode, DEMO banner unchanged.
- Commits end with the repo attribution trailer from the session instructions. Before each commit run `pnpm --filter @storefront/web typecheck` and the task's tests.

## Review Focus

1. Scanner adds a suffix (`\t`, `\r`) or a `]E0` identifier prefix: the code still resolves (Task 1 test).
2. A generated or legacy `20…` EAN-13 whose digits 3–7 equal a weighted PLU resolves to its own variant, not a weighed line (Task 2 test).
3. Camera sees one barcode for 5 s: one dispatch per 1500 ms in continuous mode, one in single mode; wedge repeats all count (Task 3 test).
4. Permission denied, no camera, insecure origin, tab hidden, route change: a clear message or the stream stopped, never a dead viewfinder or a live camera (Task 4 tests).
5. Linking races and limits: another register links the same code first (409), the 20-alternate limit, going offline mid-link, a cashier role (Task 6 tests).
6. Scanning while typing in an ordinary field (search, quantity, notes) never triggers a scan action (Task 3 test).

## File Structure

- Create `apps/web/src/lib/scan/normalise.ts`, `classify.ts`, `store-code.ts`, `resolve.ts`, `handler-stack.ts`, `duplicate-guard.ts`, `wedge.ts`, `link-store.ts`, `ScanProvider.tsx` (+ `*.test.ts(x)` beside each).
- Create `apps/web/src/lib/scan/camera/engine.ts`, `native-engine.ts`, `zxing-engine.ts`, `confirm-reads.ts`, `useCameraScan.ts`.
- Create `apps/web/src/components/scan/CameraScanner.tsx`, `ScanInput.tsx`, `CodeChip.tsx`.
- Create `apps/web/src/features/barcodes/link.ts`, `LinkSheet.tsx`, `LinkHost.tsx`.
- Create `apps/web/src/features/labels/Labels.tsx`, `labels-model.ts`, `LabelSheet.tsx`, `useLabelHandoff.ts`; delete `apps/web/src/features/merchant/BarcodeLabelStudio.tsx` after its code moves.
- Create `apps/web/src/features/merchant/VariantBarcodeField.tsx`.
- Modify `AppShell.tsx` (provider, host, scan button, nav), `App.tsx` (route), `state/permissions.ts` (route key), `api/live.ts` and `api/demo/service.ts` (lookup order, generator), `Register.tsx`, `Products.tsx`, `Inventory.tsx`, `InventoryCounts.tsx`, `Purchasing.tsx`, `useScanner.ts`, `packages/ui/src/Toast.tsx`, `public/sw.js`.
- Create `docs/handoffs/pr-b-barcode-request.md`; modify `docs/api-contract.md` (one pointer line).

---

### Task 1: Pure code helpers (normalise, classify, store code)

**Files:**
- Create: `apps/web/src/lib/scan/normalise.ts`, `classify.ts`, `store-code.ts`
- Test: `apps/web/src/lib/scan/normalise.test.ts`, `classify.test.ts`, `store-code.test.ts`

**Interfaces:**
- Produces:
  - `normaliseScan(raw: string): { ok: true; code: string } | { ok: false; reason: 'empty' | 'too-long' | 'non-ascii' }`
  - `type CodeKind = 'ean13' | 'upca' | 'ean8' | 'store' | 'legacy-store' | 'scale-like' | 'numeric-bad-check' | 'code128' | 'invalid'`
  - `type CodeInfo = { kind: CodeKind; severity: 'ok' | 'warn' | 'error'; canLink: boolean; label: string; message: string }`
  - `classifyCode(code: string, ctx?: { weightedPlus?: ReadonlySet<string> }): CodeInfo`
  - `STORE_CODE_ALPHABET: string`, `luhn32(data: string): string`, `isStoreCode(code: string): boolean`, `generateStoreCode(random?: (n: number) => Uint8Array): string`

- [ ] **Step 1: Write failing tests.** `normalise.test.ts`: `'4006381333931\r\n'`, `'\t4006381333931'`, `']E04006381333931'` all return `{ok:true, code:'4006381333931'}`; `''`, `'x'.repeat(81)`, `'é'` return `empty`, `too-long`, `non-ascii`; digits are never changed (`'0036000291452'` stays). `classify.test.ts` (table-driven): `4006381333931`→`ean13` ok; `036000291452`→`upca`; `96385074`→`ean8`; `4006381333932`→`numeric-bad-check` warn canLink true; `SF`+valid→`store`; a valid EAN-13 starting `2` whose digits 3–7 are in `weightedPlus`→`scale-like` error canLink false; a valid `20…` EAN-13 with no PLU match→`legacy-store` warn canLink true; `ABC-123`→`code128`; `''`→`invalid`. `store-code.test.ts`: 10,000 generated codes all match `/^SF[0-9A-HJKMNP-TV-Z]{9}$/`, pass `isStoreCode`, are never `isValidEan13`/`isValidUpcA`, never start with `2`; every single-character substitution of one sample code fails `isStoreCode`; a stub `random` returning bytes `>= 224` for the first draw still yields unbiased output (bytes `>= 224` rejected, 224 = 7×32).
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- src/lib/scan` — Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the three modules with the signatures above. `classifyCode` follows the spec §2 order and reuses `isValidEan13`, `isValidUpcA`, `isValidEan8`, `encodeBarcode` from `@storefront/domain`. `luhn32` is Luhn mod-N: from the rightmost data char double every second one (index mod 32 with digit-sum in base 32), check = `(32 - sum % 32) % 32`.
- [ ] **Step 4: Run** the same command — Expected: PASS.
- [ ] **Step 5: Commit** `feat(scan): normalise, classify and store-code helpers`.

### Task 2: Resolution order and the collision fix

**Files:**
- Create: `apps/web/src/lib/scan/resolve.ts`
- Modify: `apps/web/src/api/live.ts` (`findVariantByCode`), `apps/web/src/api/demo/service.ts` (`findVariantByCode`, `generateVariantBarcode`)
- Test: `apps/web/src/lib/scan/resolve.test.ts`, `apps/web/src/api/integration.test.ts` (extend)

**Interfaces:**
- Consumes: `buildScanIndex`, `indexedExactMatches` (`lib/fuzzy.ts`), `generateStoreCode` (Task 1).
- Produces: `type ResolveResult<T> = { kind: 'found'; item: T; via: 'local' | 'server' } | { kind: 'ambiguous' } | { kind: 'unknown'; offline: boolean } | { kind: 'error' }` and `resolveScan<T>(code: string, deps: { index: ReadonlyMap<string, readonly T[]>; online: boolean; storeId?: string; lookup: (code: string, storeId?: string) => Promise<T | null> }): Promise<ResolveResult<T>>`.

- [ ] **Step 1: Write failing tests.** Table-driven in `resolve.test.ts`: one local hit→`found/local`; two local hits→`ambiguous`; local miss and offline→`{unknown, offline:true}` without calling `lookup`; local miss online and `lookup` returns item→`found/server`; `lookup` null→`unknown`; `lookup` throws→`error`. In `integration.test.ts` against the demo service: a variant whose main barcode is a valid `20…` EAN-13 and a weighted variant whose PLU equals digits 3–7 of that code: `findVariantByCode(thatCode)` returns the barcode's own variant (exact before scale). A serial identifier still wins over everything. `generateVariantBarcode` in demo returns a code passing `isStoreCode`.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- resolve integration` — Expected: FAIL.
- [ ] **Step 3: Implement** `resolveScan`; reorder both `findVariantByCode` implementations to serial → `GET /variants?barcode=` (demo equivalent) → scale lookup, scale only when the exact lookup returned nothing; switch the demo generator to `generateStoreCode`.
- [ ] **Step 4: Run** the same command — Expected: PASS; also `pnpm --filter @storefront/web test` Expected: all existing tests still PASS.
- [ ] **Step 5: Commit** `fix(scan): exact barcode beats scale-label parsing; store-code generator in demo`.

### Task 3: Scan service (handler stack, wedge source, provider)

**Files:**
- Create: `lib/scan/handler-stack.ts`, `duplicate-guard.ts`, `wedge.ts`, `ScanProvider.tsx`
- Modify: `features/register/useScanner.ts` (becomes a thin wrapper over `attachWedge`), `features/register/Register.tsx` (register through `useScanHandler`), `features/shell/AppShell.tsx` (mount provider)
- Test: `handler-stack.test.ts`, `duplicate-guard.test.ts`, `wedge.test.ts`, `ScanProvider.test.tsx`; existing `features/register/components.test.tsx` must still pass.

**Interfaces:**
- Produces:
  - `type ScanSource = 'wedge' | 'camera' | 'manual'`; `type ScanEvent = { code: string; source: ScanSource }`
  - `type ScanHandler = { id: string; modal?: boolean; priority?: number; blockOnOverlay?: boolean; onScan: (e: ScanEvent) => void }`
  - `createHandlerStack(): { register(h: ScanHandler): () => void; pick(overlayOpen: boolean): ScanHandler | undefined; hasModal(): boolean }` — modal handlers beat all, then highest `priority`, then latest registered; a handler with `blockOnOverlay` (default true) is skipped when `overlayOpen` and the pick is not modal.
  - `createDuplicateGuard(windowMs = 1500): (code: string, now: number, source: ScanSource) => boolean` returns true when a **camera** read repeats within the window; wedge and manual are never deduplicated.
  - `attachWedge(opts: { onCode: (code: string) => void; isBlocked: (e: KeyboardEvent) => boolean; minLength?: number; maxGapMs?: number }): () => void`
  - `ScanProvider` (component), `useScanHandler(h: Omit<ScanHandler,'id'> & { enabled?: boolean })`, `useScan(): { dispatch(raw: string, source: ScanSource): void; openCamera(mode: 'single' | 'continuous', onCode?: (code: string) => void): void; cameraSupported: boolean }`, `setDefaultHandler`-style prop `defaultHandler?: (e: ScanEvent) => void` on `ScanProvider`.

- [ ] **Step 1: Write failing tests.** Stack: modal beats priority; priority beats recency; overlay skips non-modal; unregister restores the previous handler. Guard: camera same code at 0 ms and 1499 ms duplicate, at 1500 ms not; wedge never duplicate; a different code never duplicate. Wedge: keys 10 ms apart then Enter emit once; keys 200 ms apart do not; focus in an `input`, `textarea`, `select` or contenteditable never emits (Review Focus 6); Ctrl/Meta/Alt combos reset. Provider: `dispatch(']E0123456\r','wedge')` reaches the top handler as `123456`; invalid code announces and toasts, no handler call; no handler → `defaultHandler` called; an open modal dialog silences non-modal handlers but a modal handler still receives.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- src/lib/scan src/features/register/components` — Expected: FAIL.
- [ ] **Step 3: Implement** the modules. `ScanProvider` normalises via `normaliseScan`, applies the duplicate guard for camera, picks a handler with `registerOverlayOpen()` from `features/register/interaction.ts`, and mounts `attachWedge` once. Move Register to `useScanHandler({ blockOnOverlay: true, onScan: e => void handleCode(e.code) })` preserving its existing `scannerMode`, `ready` and `modalBusy` conditions via `enabled`.
- [ ] **Step 4: Run** the same command plus `pnpm --filter @storefront/web test` — Expected: PASS, no register regression.
- [ ] **Step 5: Commit** `feat(scan): app-wide scan service with handler stack`.

### Task 4: Camera scanning

**Files:**
- Create: `lib/scan/camera/engine.ts`, `native-engine.ts`, `zxing-engine.ts`, `confirm-reads.ts`, `useCameraScan.ts`; `components/scan/CameraScanner.tsx`
- Modify: `apps/web/package.json` (add `zxing-wasm`), `public/sw.js`, `features/shell/AppShell.tsx` (top-bar scan button), `ScanProvider.tsx` (`openCamera`)
- Test: `confirm-reads.test.ts`, `useCameraScan.test.tsx`, `CameraScanner.test.tsx`; `e2e/pwa.spec.ts` extended

**Interfaces:**
- Produces:
  - `interface ScanEngine { detect(video: HTMLVideoElement): Promise<string | null>; dispose(): void }`
  - `createNativeEngine(): Promise<ScanEngine | null>` (null unless `BarcodeDetector` exists and supports `ean_13, ean_8, upc_a, upc_e, code_128`); `createZxingEngine(): Promise<ScanEngine>` via dynamic `import()`
  - `createReadConfirmer(required = 2): (code: string | null) => string | null` returns the code only after `required` identical consecutive reads
  - `useCameraScan(opts: { active: boolean; mode: 'single' | 'continuous'; onCode: (code: string) => void; makeEngine?: () => Promise<ScanEngine> }): { videoRef: RefObject<HTMLVideoElement>; state: 'starting' | 'scanning' | 'denied' | 'no-camera' | 'insecure' | 'error'; torch: { supported: boolean; on: boolean; toggle(): void } }`
  - `CameraScanner(props: { open: boolean; mode: 'single' | 'continuous'; onClose(): void; onCode(code: string): void })`

- [ ] **Step 1: Write failing tests** with a fake engine and fake timers. Confirmer: `A,A`→emits once on the second; `A,B,A`→never. Hook: a fake `getUserMedia` stream; fake engine returns `A` every tick for 5 s: single mode calls `onCode` once and stops tracks; continuous calls once per 1500 ms; `getUserMedia` rejecting `NotAllowedError`→`denied`, `NotFoundError`→`no-camera`, `window.isSecureContext=false`→`insecure` (no stream requested); `document.visibilitychange` to hidden and unmount both stop every track (Review Focus 4). Component: denied state shows the fix instructions and keeps the manual entry hint; `role="dialog"`, focus trapped, Escape closes; single mode closes after a scan; continuous mode stays open; a polite live region announces the code.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- camera CameraScanner` — Expected: FAIL.
- [ ] **Step 3: Implement.** Constraints: `facingMode: {ideal:'environment'}`, 1280×720 ideal; detect on the central 80% crop of a reused canvas; `setTimeout` loop about 100 ms; vibrate 40 ms where supported and call `playScanSound()` when the `scanSound` pref is on; torch via `track.getCapabilities().torch`. Run `pnpm --filter @storefront/web add zxing-wasm`; load its wasm from a bundled `?url` import. Inspect `public/sw.js` and add the wasm and chunk URLs to whatever cache list it uses so the fallback works offline. Top-bar button in `AppShell` shows only when `navigator.mediaDevices?.getUserMedia` and `isSecureContext`, labelled "Scan with camera", ≥44 px, opens continuous mode into `dispatch(code,'camera')`.
- [ ] **Step 4: Run** the same command and `pnpm --filter @storefront/web build` — Expected: tests PASS, build succeeds, zxing is a separate lazy chunk (check the build output lists it).
- [ ] **Step 5: Commit** `feat(scan): phone and tablet camera scanning with lazy ZXing fallback`.

### Task 5: ScanInput and CodeChip

**Files:**
- Create: `components/scan/ScanInput.tsx`, `components/scan/CodeChip.tsx`
- Test: `components/scan/ScanInput.test.tsx`

**Interfaces:**
- Consumes: `useScan().openCamera`, `classifyCode`.
- Produces: `ScanInput(props: { label: string; value: string; onChange(v: string): void; onCommit?(v: string): void; disabled?: boolean; camera?: boolean; invalid?: boolean; 'aria-describedby'?: string })`; `CodeChip(props: { info: CodeInfo })` — icon plus text, colour never the only signal.

- [ ] **Step 1: Write failing tests:** typing updates `onChange`; Enter calls `onCommit` with the trimmed, `normaliseScan`-cleaned value and does not submit a surrounding form; the camera button calls `openCamera('single', …)` and the result fills the field; `camera={false}` or unsupported hides the button; `CodeChip` renders the `label` text for each severity.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- ScanInput` — Expected: FAIL.
- [ ] **Step 3: Implement** both components using existing `Input`/`Button` from `@storefront/ui`; field never rewrites typed text except trimming and noise stripping on commit.
- [ ] **Step 4: Run** same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(scan): ScanInput and CodeChip components`.

### Task 6: Linking workflow (LinkSheet, linkCode, register toast)

**Files:**
- Create: `features/barcodes/link.ts`, `LinkSheet.tsx`, `LinkHost.tsx`, `lib/scan/link-store.ts`
- Modify: `packages/ui/src/Toast.tsx` (optional `action: { label: string; onClick(): void }`), `features/shell/AppShell.tsx` (mount `LinkHost`), `features/register/Register.tsx` (unknown branch), `features/merchant/Products.tsx` (`?new=1&barcode=&return=` opens `ProductSheet` prefilled)
- Test: `features/barcodes/link.test.ts`, `LinkSheet.test.tsx`; `packages/ui` Toast test; extend `features/register/components.test.tsx`

**Interfaces:**
- Consumes: `classifyCode`, `useSession().{api,can}`, `useToast`, `Combobox`, products query key `['products']`.
- Produces:
  - `linkCode(api: Api, code: string, variant: Pick<Variant,'id'|'barcode'>, weightedPlus?: ReadonlySet<string>): Promise<{ role: 'main' | 'alternate' }>` — refuses `invalid`/`scale-like` (`LinkError('RESERVED_CODE'|'INVALID_CODE')`); main via `updateVariant(id,{barcode})` when no main code, else `addVariantBarcodeAlias(id, code, 'auto')`; maps `SCAN_CODE_CONFLICT`, `SCAN_ALIAS_LIMIT` to `LinkError`; same code to same variant is success without a write.
  - `useLinkPrompt` zustand store: `{ open(req: { code: string; onLinked?(v: {variantId: string; role: 'main'|'alternate'}): void }): void; close(): void; current: … }`
  - `LinkSheet(props: { code: string; onClose(): void; onLinked(...): void; onCreate(): void })`

- [ ] **Step 1: Write failing tests.** `linkCode`: no main→`role:'main'` and `updateVariant` called; has main→`'alternate'` and alias API called; `scale-like` and `invalid` refused with no API call; conflict and limit errors surface as `LinkError` with the owning product name when known; repeated link is idempotent. `LinkSheet`: search narrows by name, SKU and barcode; Enter on the highlighted row links; offline shows the disabled explanation; role without `catalog:write` never renders the sheet. Register: unknown code online with `catalog:write` shows a toast with a **Link…** action (no dialog opens, cart untouched); cashier sees "Not in catalog — ask a manager to link it" with no action; after linking, the original scan is replayed once and the item is added (Review Focus 5).
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- link LinkSheet components` and `pnpm --filter @storefront/ui test` — Expected: FAIL.
- [ ] **Step 3: Implement.** On success: invalidate `['products']` and `['catalog']`, refresh the local scan index and offline catalog cache entry, toast "Linked to <product> as <main|alternate> code", announce, call `onLinked`. "Create new product" navigates to `/products?new=1&barcode=<code>&return=<path>`; after the product saves, navigate to `return` and replay the scan. **Deviation from spec §5:** the server does not accept an override token for catalog writes, so a cashier cannot link via manager override; the cashier toast tells them to switch to a manager (PIN switch) and rescan. Record this in the contract request (Task 10).
- [ ] **Step 4: Run** the same commands — Expected: PASS.
- [ ] **Step 5: Commit** `feat(barcodes): link unknown codes from anywhere`.

### Task 7: Labels page

**Files:**
- Create: `features/labels/Labels.tsx`, `labels-model.ts`, `LabelSheet.tsx`, `useLabelHandoff.ts`
- Modify: `state/permissions.ts` (`RouteKey` gains `'labels'` → `catalog:read`), `App.tsx` (route `labels`), `features/shell/AppShell.tsx` (nav item "Labels" in Manage), `features/merchant/Products.tsx` (Print labels navigates)
- Delete: `features/merchant/BarcodeLabelStudio.tsx`
- Test: `features/labels/labels-model.test.ts`, `Labels.test.tsx`

**Interfaces:**
- Produces: `PRESETS` (the five presets moved verbatim), `labelProblem(item, format, widthMm): string | null` (moved `problem()`), `buildQueue(items, copies, limit = 200)`, `paginate(queue, preset)`; `useLabelHandoff(): { variantIds: string[]; setIds(ids: string[]): void }` reading router state, then `?ids=` (max 50), then `sessionStorage` key `storefront.labels.handoff`; `Labels()` route component.

- [ ] **Step 1: Write failing tests.** Model: queue over 200 labels reports the limit; missing code and too-narrow label report the moved messages; `paginate` splits by `cols*rows`; an 11-character `SF` code on the 38 mm preset reports "Choose a wider label". Page: renders at `/labels`; selection from router state is queued with one copy each; filters *All / No barcode / Legacy code*; a row without a code shows **Generate store code** (needs `catalog:write`); Print is disabled with a visible reason when invalid; a wedge scan of a known code adds one copy and an unknown code opens the link sheet; **Link mode** loop re-arms after each link and keeps a tally; `canAccess` hides the nav item and the route for roles without `catalog:read`.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- labels` — Expected: FAIL.
- [ ] **Step 3: Implement** by moving, not rewriting, the preset, `problem()` and `Label` code; two-column layout (picker and queue left, sticky preview right, stacked on mobile); keep the `.sf-l2-print` portal and `window.print()` flow and the SVG download. Remove the dialog and its `Products.tsx` state; "Print labels" calls `navigate('/labels', { state: { variantIds } })`.
- [ ] **Step 4: Run** same plus `pnpm --filter @storefront/web typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(labels): dedicated labels page replaces the popup`.

### Task 8: Product form barcode section

**Files:**
- Create: `features/merchant/VariantBarcodeField.tsx`
- Modify: `features/merchant/Products.tsx` (`ProductSheet` uses it in place of the plain barcode `Field`)
- Test: `features/merchant/VariantBarcodeField.test.tsx`

**Interfaces:**
- Consumes: `ScanInput`, `CodeChip`, `classifyCode`, `generateStoreCode`, `useScanHandler`, `useLinkPrompt`.
- Produces: `findCodeOwner(code: string, products: Product[], selfVariantId?: string): { productName: string; variantId: string } | null` (pure, uses `scanCodeKey`); `VariantBarcodeField(props: { variantId?: string; value: string; onChange(v: string): void; aliases: string[]; readOnly: boolean; canWrite: boolean; products: Product[]; onAliasesChanged(): void })`.

- [ ] **Step 1: Write failing tests.** `findCodeOwner` matches main, alternate and SKU by `scanCodeKey` and ignores self. Field: shows the chip for each kind; duplicate message "Already used by <product>" after 300 ms debounce and a blocking `aria-invalid`; `scale-like` blocks save; **Generate** is hidden when a code exists, calls `api.generateVariantBarcode` for saved variants and `generateStoreCode()` locally for unsaved; the preview renders `BarcodeSvg` for a valid code; alternates list with confirm-then-remove, add via typing or scan; **Upgrade** on a `legacy-store` code adds the old code as an alternate first, then sets the new `SF` main, so a failure after step one leaves both codes valid; **Print label** links to `/labels` only for saved variants.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- VariantBarcodeField` — Expected: FAIL.
- [ ] **Step 3: Implement.** `ProductSheet` registers one modal scan handler while open that fills the barcode of the last-focused variant (default first) through the same classification path. Save is blocked while any variant has an error-severity code or an unresolved duplicate. After the server reports a conflict on a locally generated code, regenerate once and retry.
- [ ] **Step 4: Run** same plus `pnpm --filter @storefront/web test` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(products): scan, generate, validate and preview barcodes in the product form`.

### Task 9: Scan everywhere (Products, Inventory, default, counts, PO receiving)

**Files:**
- Modify: `features/merchant/Products.tsx` (`?focus=<variantId>` and scan handler), `features/merchant/Inventory.tsx`, `features/merchant/InventoryCounts.tsx`, `features/merchant/Purchasing.tsx` (`PurchaseOrderDialog`), `features/shell/AppShell.tsx` (default handler)
- Test: `features/merchant/scan-handlers.test.tsx`

**Interfaces:**
- Consumes: `useScanHandler`, `resolveScan`, `useLinkPrompt`, products/catalog queries.
- Produces: `useCatalogResolver(): (code: string) => Promise<ResolveResult<Variant>>` in `lib/scan/useCatalogResolver.ts` — builds the index from the loaded catalog and calls `api.findVariantByCode`.

- [ ] **Step 1: Write failing tests** per row of spec §7: Products scan opens that product and unknown opens the link prompt; Inventory scan sets the filter and highlights the row; default handler navigates to `/products?focus=<id>` on a hit and opens the link prompt on a miss, and does nothing while typing in a field; counts: a scan adds 1 to that line's counted value with an Undo toast, unknown shows the link toast; PO receive: a scan adds 1 to `recv[itemId]` capped at the remaining quantity, an item not on the order warns without changing any value (still idempotent with the existing receive key behaviour).
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- scan-handlers` — Expected: FAIL.
- [ ] **Step 3: Implement** each handler through `useScanHandler`; dialogs that own a handler pass `modal: true` so the page behind is suspended; announce every result.
- [ ] **Step 4: Run** same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(scan): scanning on products, inventory, counts, receiving and everywhere else`.

### Task 10: Contract request, end-to-end tests and verification

**Files:**
- Create: `docs/handoffs/pr-b-barcode-request.md`, `apps/web/e2e/barcode-linking.spec.ts`
- Modify: `docs/api-contract.md` (one pointer line), `apps/web/e2e/helpers.ts` only if a camera helper is needed

- [ ] **Step 1: Write the contract request** in the style of `docs/handoffs/pr-b-loyalty-store-credit-request.md`, with: Why, Current state (verified: scale lookup precedes exact, `PATCH` barcode is not audited, generator prefix `20`), and the proposals from the spec §10 items 1–5, plus item 6: accept a manager override token (or equivalent) for catalog barcode links so cashiers can link after approval. State that web ships against the existing API first and which web fallbacks disappear when each item lands.
- [ ] **Step 2: Write Playwright tests** in demo mode: (a) wedge-scan a known code on `/products` opens that product; (b) scan an unknown code on `/products`, link it to a product without a code, rescan, product opens; (c) at the register an unknown scan shows the toast, the manager links it from the toast, the item is added to the cart; (d) `/labels`: queue from Products "Print labels", Generate store code, Print enabled, Link mode link-and-continue; (e) camera: stub `window.BarcodeDetector` and Chromium fake video (`--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream` in `playwright.config.ts` launch args) so a scan lands once; repeat with `BarcodeDetector` deleted to exercise the ZXing path; (f) axe on `/labels` and the link sheet, DEMO banner visible on each.
- [ ] **Step 3: Run** `pnpm typecheck && pnpm test && pnpm build` — Expected: all PASS; then `pnpm --filter @storefront/web e2e -- barcode-linking` — Expected: PASS.
- [ ] **Step 4: Manual check** at desktop, tablet and phone widths in light and dark; record results and any gaps (iOS camera needs a real device) in the PR description.
- [ ] **Step 5: Commit** `docs+test: barcode contract request and end-to-end coverage`; push; update PR #61 description to the implementation PR template (Summary, Ownership, Validation results, Remaining work/risks).
