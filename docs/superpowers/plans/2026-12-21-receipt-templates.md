# Receipt Templates and Designer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a merchant pick one of three receipt presets (Simple, Beautiful, Detailed Invoice) and configure store details, logo, warranty/terms, signature area and section toggles, with every receipt output rendering from one shared model.

**Architecture:** A pure `buildReceiptModel(receipt, template, ctx)` turns server receipt data plus a `ReceiptTemplate` into a `ReceiptViewModel`. Three thin renderers (React/HTML, plain text, ESC/POS) consume that model. The template is org-level JSON; store phone/email/website are per-store. Web side is built against `docs/api-contract.md` with demo-mode storage; live wiring lands when PR-A ships the contract.

**Tech Stack:** React 18 + TypeScript, Vitest (`apps/web`), Playwright (`apps/web/e2e`), `@storefront/ui`, plus two new small deps: `@fontsource-variable/plus-jakarta-sans` and `qrcode-generator`.

**Spec:** `docs/superpowers/specs/2026-12-21-receipt-templates-design.md`

## Global Constraints

- Work on branch `claude/intelligent-mccarthy-pngakz`; primary files `apps/web/**`, `packages/ui/**` (CLAUDE.md). No server/migration/contract-schema code: PR-A owns it. Report contract needs in `docs/api-contract.md` (proposal section) instead.
- Simple preset is the default and must be output-identical to today's receipt (thermal text, ESC/POS bytes, HTML structure/test ids `receipt`).
- DEMO flag and provisional label render on every preset, paper and output.
- Gift receipt stays price-free and image-free on every preset (whitelist path, spec anti-goal).
- Merchant text is plain text only, rendered as React text nodes (never `dangerouslySetInnerHTML`); caps: header 240, footer 400, warrantyNotes 600, terms 800 chars.
- Accent color `#rrggbb`, must reach contrast ratio ≥ 4.5 against `#ffffff` or is clamped darker.
- Logo upload: PNG/JPEG/WebP, resized client-side to ≤ 400 px wide, ≤ 2 MB (server limit).
- No third-party font/network request: font is bundled via the build.
- Receipt prints must work offline: missing logo/thumbnail hides only that image.
- Commits end with the repo attribution trailer from the session instructions. Verify with `pnpm --filter @storefront/web test` and `pnpm --filter @storefront/web typecheck` before each commit.

## Review Focus

1. Merchant text containing `<script>`, HTML tags, or a 200-char unbroken string: shown as literal text, wraps, no layout break (Task 4 test).
2. Logo or product image URL fails/offline: receipt still renders and prints, line stays (Task 6 test).
3. Refund (negative payment) and partially returned lines: appear with correct sign/labels on all three presets (Task 2 test).
4. Gift receipt under Beautiful/Detailed: no prices, no images, no QR (Task 2 test).
5. Stored template is `null`, malformed JSON, or `version: 2`: falls back to Simple without throwing (Task 1 test).

## File Structure

- Create `apps/web/src/lib/receipt/template.ts` — types, defaults, `resolveTemplate`, accent clamp.
- Create `apps/web/src/lib/receipt/model.ts` — `buildReceiptModel` (pure).
- Create `apps/web/src/lib/receipt/html.tsx` — `ReceiptDocument` React renderer for all presets.
- Create `apps/web/src/lib/receipt/receipt.css` — preset styles (imported by `html.tsx`).
- Create `apps/web/src/lib/receipt/qr.ts` — `qrSvgPath(text): string`.
- Create `apps/web/src/features/merchant/ReceiptDesigner.tsx` — Settings designer (replaces `ReceiptSettings` body).
- Modify `apps/web/src/lib/receipt-text.ts`, `lib/escpos.ts`, `features/register/Receipt.tsx`, `features/merchant/Settings.tsx`, `api/types.ts`, `api/demo/service.ts`, `api/demo/seed.ts`, `api/live.ts`, `app.css` (remove superseded rules only after Task 4).
- Tests: `apps/web/src/lib/receipt/*.test.ts(x)`, `apps/web/src/features/merchant/ReceiptDesigner.test.tsx`, `apps/web/e2e/receipt-templates.spec.ts`.
- Docs: `docs/api-contract.md` (proposal), `docs/operations/receipt-templates.md`.

---

### Task 1: Template type, defaults and safe resolver

**Files:**
- Create: `apps/web/src/lib/receipt/template.ts`
- Test: `apps/web/src/lib/receipt/template.test.ts`

**Interfaces:**
- Produces:
  - `type ReceiptPreset = 'simple'|'beautiful'|'detailed'`
  - `type ReceiptSections = { logo; storeContact; taxId; customer; sku; productImage; productDescription; taxBreakdown; payments; qr; warranty; signature: boolean }`
  - `type ReceiptTemplate = { version:1; preset:ReceiptPreset; accent:string; logoAssetId:string|null; show:ReceiptSections; texts:{header:string;footer:string;warrantyNotes:string;terms:string}; signature:{customer:boolean;authorised:boolean;label:string}; defaultPaper:'thermal'|'a4' }`
  - `const TEXT_LIMITS: {header:240;footer:400;warrantyNotes:600;terms:800}`
  - `presetDefaults(preset: ReceiptPreset): ReceiptTemplate`
  - `resolveTemplate(raw: unknown, legacy?: {header?:string|null; footer?:string|null}): ReceiptTemplate`
  - `clampAccent(hex: string): string`, `contrastRatio(hexA: string, hexB: string): number`

- [ ] **Step 1: Write failing tests** in `template.test.ts`:
  - `resolveTemplate(null)` equals `presetDefaults('simple')`.
  - `resolveTemplate('{bad json')`, `resolveTemplate({version:2,preset:'beautiful'})`, `resolveTemplate({preset:'nope'})` all return the Simple defaults (Review Focus 5).
  - `resolveTemplate(null,{header:'Acme',footer:'Thanks'}).texts` is `{header:'Acme',footer:'Thanks',...''}` (legacy header/footer carry over).
  - Partial `{version:1,preset:'beautiful',show:{qr:true}}` keeps Beautiful defaults for other toggles and sets `show.qr` true.
  - Texts longer than `TEXT_LIMITS` are truncated; non-string text becomes `''`.
  - `clampAccent('#ffee00')` returns a color with `contrastRatio(…,'#ffffff') >= 4.5`; `clampAccent('red')` returns the preset default accent; valid dark accent returned unchanged.
  - `presetDefaults('simple').show.productImage === false`, `presetDefaults('beautiful').show.productImage === true && .show.productDescription === true`, `presetDefaults('detailed')` has `taxBreakdown`, `warranty`, `signature` true and `defaultPaper === 'a4'`.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- template.test` → FAIL (module missing).
- [ ] **Step 3: Implement** the signatures above. Resolver never throws; unknown keys dropped; booleans coerced only when `typeof === 'boolean'`. Defaults: Simple accent `#111111`, Beautiful `#B4532A`, Detailed `#1F4E5F`; Simple hides logo/images/descriptions/qr/signature/warranty, shows the rest as today.
- [ ] **Step 4: Run** the test → PASS.
- [ ] **Step 5: Commit** `feat(receipts): template model with safe resolver`.

### Task 2: View model (pure) with Simple parity

**Files:**
- Create: `apps/web/src/lib/receipt/model.ts`
- Test: `apps/web/src/lib/receipt/model.test.ts`
- Modify: `apps/web/src/api/types.ts` (additive optional fields, see below)

**Interfaces:**
- Consumes: `ReceiptTemplate` (Task 1); `Receipt` from `api/types.ts`.
- Additive optional fields in `api/types.ts`: `Receipt.organization.receiptTemplate?: unknown; Receipt.organization.logoUrl?: string|null; Receipt.store.phone?|email?|website?: string|null; OrderLine.imageUrl?: string|null; OrderLine.shortDescription?: string|null; Organization.receiptTemplate?: unknown; Store.phone?|email?|website?: string|null`.
- Produces:
  - `type ReceiptViewModel = { theme:{preset;accent}; flags:{demo:boolean;provisionalLabel?:string;gift:boolean}; header:{title:string;logoUrl?:string;storeName:string;address?:string;contact:string[];taxId?:string}; meta:{number:string;createdAt:string;customer?:string}; lines:{id:string;name:string;sku?:string;qtyLabel:string;unitPriceMinor:number;discountMinor:number;totalMinor:number;imageUrl?:string;description?:string;warranty?:string;returned?:number}[]; totals:{label:string;valueMinor:number;kind:'normal'|'discount'|'total'}[]; taxBreakdown?:{ratePct:number;taxableMinor:number;taxMinor:number}[]; payments:{id:string;label:string;amountMinor:number;reference?:string;changeMinor?:number;manual:boolean;refund:boolean}[]; footer:{text?:string;warrantyNotes?:string;terms?:string;signature?:{customer:boolean;authorised:boolean;label:string};qrUrl?:string} }`
  - `buildReceiptModel(receipt: Receipt, template: ReceiptTemplate, ctx: { demo?:boolean; provisionalLabel?:string; gift?:boolean; shareUrl?:string; labelOf:(l:OrderLine)=>{name:string;sku?:string} }): ReceiptViewModel`

- [ ] **Step 1: Write failing tests**:
  - Simple parity: for a fixture receipt, model `header.title` is `receiptHeader ?? organization.name`; `totals` rows are Subtotal, Discount (only when non-zero), Tax, Rounding (only when non-zero), TOTAL in that order.
  - Refund: payment with `amountMinor < 0` has `refund:true`; line with `returnedQuantity: 1` has `returned: 1`; same under `beautiful` and `detailed` (Review Focus 3).
  - Gift (`ctx.gift`): result has no `unitPriceMinor`-bearing prices (lines carry `totalMinor:0`, `unitPriceMinor:0`), no `imageUrl`, no `taxBreakdown`, no `payments`, no `qrUrl`, for all three presets (Review Focus 4).
  - Toggles: `show.productImage=false` drops `imageUrl`; `show.storeContact` false empties `contact`; `contact` lists non-empty of phone, email, website.
  - `taxBreakdown` groups lines by `round(taxMinor/taxableMinor*100)` percent, only when every taxed line has `taxableMinor`; otherwise `undefined`.
  - `warranty` line text built from `serials[].warrantyExpiresAt` as `Warranty until <locale date>` (earliest expiry) when `show.warranty`.
  - `qrUrl` only set when `show.qr && ctx.shareUrl`.
  - demo/provisional pass through to `flags`.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- model.test` → FAIL.
- [ ] **Step 3: Implement** `buildReceiptModel` per signature. Quantity label reuses today's logic from `Receipt.tsx` (weighted `quantity/quantityScale unit`, else quantity). Gift output must be built from a whitelist, not by redacting.
- [ ] **Step 4: Run** → PASS; `pnpm --filter @storefront/web typecheck` clean.
- [ ] **Step 5: Commit** `feat(receipts): pure receipt view model`.

### Task 3: Text and ESC/POS renderers read the model

**Files:**
- Modify: `apps/web/src/lib/receipt-text.ts`, `apps/web/src/lib/escpos.ts`, `apps/web/src/lib/printer.ts`
- Test: `apps/web/src/lib/receipt/outputs.test.ts`

**Interfaces:**
- Consumes: `buildReceiptModel`, `resolveTemplate`.
- Produces: `receiptText(r, fmt, opts: {demo?:boolean; template?:ReceiptTemplate})` and `buildReceiptEscPos(receipt, fmt, opts: EscPosOptions & {template?:ReceiptTemplate})`; both default to the Simple template when `template` is absent, keeping existing call sites valid. `giftReceiptText` unchanged.

- [ ] **Step 1: Write failing tests**: (a) golden test — with no template, `receiptText` and `buildReceiptEscPos` output for the existing fixture equals the current output (capture the strings/bytes from the unmodified functions first and paste them in as expected values); (b) Beautiful/Detailed templates in text add contact lines, warranty notes, terms and `Signature: ____` lines, and never include image URLs; (c) ESC/POS output for Detailed contains only `asciiSafe` characters (a ₹ or Devanagari header renders as `?`-safe, not raw bytes); (d) Review Focus 1: header `'<script>x</script>'` appears literally in text output.
- [ ] **Step 2: Run** → (a) passes, (b)–(d) FAIL.
- [ ] **Step 3: Refactor** both builders to iterate the model. ESC/POS signature area is a blank line plus `Customer signature` / `Authorised signatory` label rule; logo rasterisation is out of scope here (Task 8 follow-up note in docs).
- [ ] **Step 4: Run** `pnpm --filter @storefront/web test` → all PASS (existing `lib.test.ts` receipt cases included).
- [ ] **Step 5: Commit** `refactor(receipts): text and ESC/POS render from the view model`.

### Task 4: HTML renderer, Simple parity, ReceiptView wrapper

**Files:**
- Create: `apps/web/src/lib/receipt/html.tsx`, `apps/web/src/lib/receipt/receipt.css`
- Modify: `apps/web/src/features/register/Receipt.tsx`, `apps/web/src/app.css`
- Test: `apps/web/src/lib/receipt/html.test.tsx`

**Interfaces:**
- Consumes: `ReceiptViewModel`.
- Produces: `ReceiptDocument({model, paper, fmt, printCopy}: {model:ReceiptViewModel; paper:'thermal'|'a4'; fmt:(m:number)=>string; printCopy?:boolean}): JSX.Element` rendering root `div.receipt[data-paper][data-preset]` with `data-testid="receipt"` unless `printCopy`. `ReceiptView` keeps its current props and adds `template?: ReceiptTemplate` and `shareUrl?: string`; when absent it uses `resolveTemplate(receipt.organization.receiptTemplate, {header, footer})`.

- [ ] **Step 1: Write failing tests** (RTL, follow `components.test.tsx` setup): Simple preset renders the same visible text as today for the fixture (header, store, Receipt number row, TOTAL, payment rows, footer); DEMO flag text present when `flags.demo`; header `'<script>alert(1)</script>'` is in the DOM as text and `container.querySelector('script')` is null; a 200-char unbroken footer has `overflow-wrap:anywhere` style/class (Review Focus 1); gift model renders no currency amounts.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- html.test` → FAIL.
- [ ] **Step 3: Implement** `ReceiptDocument` (Simple styles move into `receipt.css` verbatim from `app.css` lines `.receipt…`; keep `.receipt-sheet` print rules in `app.css`). `ReceiptView` becomes: resolve template → `buildReceiptModel` → `ReceiptDocument`. Existing `ReceiptActions` unchanged except passing nothing new.
- [ ] **Step 4: Run** full web tests + `pnpm --filter @storefront/web e2e -- demo-register` → PASS (existing receipt assertions still match).
- [ ] **Step 5: Commit** `refactor(receipts): HTML renderer from the view model, Simple parity`.

### Task 5: Demo-mode storage for template and store contact

**Files:**
- Modify: `apps/web/src/api/demo/service.ts`, `apps/web/src/api/demo/seed.ts`, `apps/web/e2e/fixtures/mock-api.ts`
- Test: `apps/web/src/api/integration.test.ts` (add cases)

**Interfaces:**
- Consumes: additive types from Task 2.
- Produces: demo `updateOrganization({receiptTemplate})` persists and is returned by `me()`/`getReceipt()` as `organization.receiptTemplate`; demo `updateStore(id,{phone,email,website})` persists and `toReceipt` copies them; seed products get `imageUrl` (inline SVG data URIs) and `shortDescription` for at least 3 products, copied onto receipt lines in `toReceipt`.

- [ ] **Step 1: Write failing tests** in `integration.test.ts`: after `updateOrganization({receiptTemplate:{version:1,preset:'beautiful'}})`, `getReceipt(orderId).organization.receiptTemplate.preset === 'beautiful'`; after `updateStore(id,{phone:'+91 98765 43210'})`, receipt `store.phone` equals it; seeded order lines include `shortDescription`.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- integration` → FAIL.
- [ ] **Step 3: Implement** in demo service following the existing `updateOrganization`/`updateStore` patterns; extend `mock-api.ts` the same way for Playwright.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(receipts): demo-mode template and store contact storage`.

### Task 6: Beautiful preset

**Files:**
- Modify: `apps/web/src/lib/receipt/html.tsx`, `apps/web/src/lib/receipt/receipt.css`, `apps/web/package.json`
- Test: `apps/web/src/lib/receipt/html.test.tsx` (extend)

**Interfaces:**
- Consumes: `ReceiptViewModel.lines[].imageUrl/description`, `header.logoUrl`, `theme.accent`.
- Produces: `[data-preset="beautiful"]` styling driven by CSS variable `--r-accent`; images rendered as `<img alt="" loading="lazy" onError → hidden>`.

- [ ] **Step 1: Write failing tests**: Beautiful render shows each line's description and an `img` with `src` equal to `imageUrl`; firing `error` on the `img` removes/hides it while the line name and total remain (Review Focus 2); root has style `--r-accent` equal to the model accent; Simple render contains no `img`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**: `pnpm --filter @storefront/web add @fontsource-variable/plus-jakarta-sans`, import it in `receipt.css`/`main.tsx`, font-family stack `'Plus Jakarta Sans Variable', system-ui, sans-serif`; colored header band, rounded card, thumbnail 44 px, accent total, `print-color-adjust: exact` in `@media print`. Thermal paper for Beautiful stays legible: same layout at 72 mm, images 32 px.
- [ ] **Step 4: Run** tests → PASS; add `e2e/receipt-templates.spec.ts` skeleton later in Task 10.
- [ ] **Step 5: Commit** `feat(receipts): Beautiful preset`.

### Task 7: Detailed Invoice preset and QR

**Files:**
- Create: `apps/web/src/lib/receipt/qr.ts`
- Modify: `html.tsx`, `receipt.css`, `apps/web/package.json`, `features/register/Receipt.tsx`
- Test: `apps/web/src/lib/receipt/qr.test.ts`, `html.test.tsx` (extend)

**Interfaces:**
- Produces: `qrModules(text: string): boolean[][]` (via `qrcode-generator`, error correction `M`); Detailed layout sections: store/customer two-column block, line table with SKU and warranty column, tax breakdown table, payments, warranty notes, terms, signature lines, QR.
- `ReceiptActions` passes `shareUrl` into `ReceiptView` only when a private link already exists (created via existing `ReceiptShareControls`); otherwise QR is omitted (plan call: avoid creating server shares implicitly on print).

- [ ] **Step 1: Write failing tests**: `qrModules('https://x.test/shared-receipt#abc')` is a square matrix of length ≥ 21 and deterministic; Detailed render shows "Customer signature" and "Authorised signatory" labels when enabled and omits them when `signature` disabled; renders tax breakdown rows with percent and amounts; warranty line text visible; terms text visible; QR `svg` present only when `shareUrl` provided.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** per interface; table has `<th scope="col">`; A4 default width 760 px as today.
- [ ] **Step 4: Run** tests → PASS.
- [ ] **Step 5: Commit** `feat(receipts): Detailed Invoice preset with tax breakdown, signatures, QR`.

### Task 8: Receipt designer in Settings, logo upload

**Files:**
- Create: `apps/web/src/features/merchant/ReceiptDesigner.tsx`, `apps/web/src/lib/receipt/logo.ts`
- Modify: `apps/web/src/features/merchant/Settings.tsx` (replace `ReceiptSettings` body, keep tab name), `api/types.ts`/`demo/service.ts` (demo `uploadMedia`, mirrors `POST /media` contract)
- Test: `apps/web/src/features/merchant/ReceiptDesigner.test.tsx`, `apps/web/src/lib/receipt/logo.test.ts`

**Interfaces:**
- Consumes: `resolveTemplate`, `presetDefaults`, `ReceiptDocument`, `api.updateOrganization({receiptTemplate})`, `api.updateStore`, `useOrgSave` pattern from `Settings.tsx`.
- Produces: `ReceiptDesigner(): JSX.Element`; `resizeLogo(file: File, maxWidth = 400): Promise<Blob>` rejecting non-PNG/JPEG/WebP or > 2 MB result with `Error('Use a PNG, JPEG or WebP under 2 MB.')`.

- [ ] **Step 1: Write failing tests**: choosing the "Beautiful" preset card updates the preview (`data-preset="beautiful"`) and enables product-image toggle by default; editing header over 240 chars is blocked with counter text `240/240`; accent `#ffee00` shows contrast warning text and saved value is clamped; "Save template" calls `updateOrganization` with `receiptTemplate` (sanitized) once; logo failure leaves previous logo and shows the error; all inputs have accessible labels (`getByLabelText`); store phone/email/website save through `updateStore`. `resizeLogo` rejects `text/plain`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**: layout is a `Panel` with preset radio cards, store details, logo (file input + remove), toggles (`Switch`), text fields (`Textarea` with counters), signature options, accent picker, paper selector, live preview (`ReceiptDocument` with sample receipt incl. a product image/description), "Print test receipt" using existing `printEscPosReceipt` path. Permission gating unchanged (same as today's receipt settings).
- [ ] **Step 4: Run** tests + typecheck → PASS.
- [ ] **Step 5: Commit** `feat(receipts): receipt designer in Settings`.

### Task 9: Live wiring and contract proposal

**Files:**
- Modify: `apps/web/src/api/live.ts`, `docs/api-contract.md`
- Create: `docs/handoffs/pr-b-receipt-template-contract.md`
- Test: `apps/web/src/api/integration.test.ts` (live adapter case with mocked fetch)

**Interfaces:**
- Contract requested from PR-A (documented, not implemented): `organizations.receipt_template` JSON on `PATCH /organization` and `/auth/me`; `stores.phone|email|website` on `POST/PATCH /stores`; `GET /orders/:id/receipt` returns `organization.receiptTemplate`, `organization.logoUrl`, `store.phone|email|website`, lines `imageUrl`, `shortDescription`; public share snapshot embeds template, inlined small logo, thumbnails and descriptions; logo media readable for receipts.

- [ ] **Step 1: Write failing test**: live `updateOrganization({receiptTemplate})` sends the field in the PATCH body unchanged; live `getReceipt` passes through new optional fields; unknown fields from an older server (absent) leave Simple rendering.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** pass-through in `live.ts`; write the contract proposal doc with the five requests and field shapes. Mark Task 9 deliverable as "web ready, server pending PR-A" in the PR description.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `docs(receipts): contract proposal for PR-A; live adapter pass-through`.

### Task 10: End-to-end, accessibility, visual checks and docs

**Files:**
- Create: `apps/web/e2e/receipt-templates.spec.ts`, `docs/operations/receipt-templates.md`
- Modify: `apps/web/e2e/screenshots.spec.ts` (add receipt captures)

- [ ] **Step 1: Write the Playwright spec** (demo mode, follow `demo-register.spec.ts` helpers): open Settings → Receipts, pick Beautiful, set store phone and warranty note, save, complete a demo sale, assert the receipt shows `DEMO — NOT A REAL SALE`, phone, warranty note and a product thumbnail; repeat with Detailed on A4 and assert signature labels and tax rows; switch to Simple and assert no `img`; run `@axe-core/playwright` on the designer and on each receipt; emulate offline and assert the receipt still renders with a blocked image.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web e2e -- receipt-templates` → expected FAIL until selectors align, then fix.
- [ ] **Step 3: Add screenshots** of each preset at thermal and A4, light and dark UI, to `docs/screenshots` via `pnpm --filter @storefront/web e2e:screenshots`; inspect visually for overflow and print contrast.
- [ ] **Step 4: Write** `docs/operations/receipt-templates.md` (how merchants configure, ESC/POS limits, known pending PR-A items). Run full `pnpm test`, `pnpm typecheck`, `pnpm --filter @storefront/web e2e` → PASS.
- [ ] **Step 5: Commit** `test(receipts): e2e, a11y and visual coverage; operations doc`.

---

## Self-review notes

- Spec coverage: presets (T1,T4,T6,T7), store details/logo/notes/signature/toggles (T1,T7,T8), one pipeline (T2–T4), designer + preview (T8), server contract list (T9), offline/XSS/gift/demo constraints (T2–T4,T6,T10), testing (all, T10).
- Plan calls beyond the spec: QR only appears when a private link already exists; logo rasterisation for ESC/POS deferred (documented, not built); tax breakdown hidden when line `taxableMinor` is missing.
