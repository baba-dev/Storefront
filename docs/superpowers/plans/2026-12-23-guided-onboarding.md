# Guided Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show every new live owner a short, beautiful setup flow (business → tax → products → open register → ready to sell, then optional receipts) instead of the bare dashboard, with a "change this later in Settings → X" link on every step.

**Architecture:** Rework the unused `/setup` wizard into small step components under `apps/web/src/features/onboarding/`. Pure helpers (`progress.ts`) decide "done / where to resume / where to change it"; a hook feeds `HomeRedirect`. All saves go through the existing `Api` methods. No API, contract or migration changes (PR-A owns those).

**Tech Stack:** React 19, react-router, TanStack Query, `@storefront/ui`, Vitest + Testing Library, Playwright (+ axe) with `e2e/fixtures/mock-api.ts`.

**Spec:** `docs/superpowers/specs/2026-12-23-guided-onboarding-design.md`

## Global Constraints
- Only `apps/web/**` changes; do not touch `apps/api`, `packages/db|domain|contracts`, or migrations.
- Route stays `/setup`. Redirect only from `/` and only for live-mode **owners**; never in demo mode.
- Done = flag (`finished` or `skipped`) stored per organization in `localStorage` key `storefront-onboarding:<orgId>`, **or** the org already has a product or an order.
- Currency is read-only everywhere in the flow, with the text "Fixed after registration."
- Money in integer minor units via `parseMajor(input, currency, locale)`; tax percent ↔ basis points (`Math.round(pct * 100)`), valid range 0–100 %.
- No sample/demo products in live mode. Failed saves never advance a step and show `describeError` copy.
- Every step shows `WhereToChange` with the exact destinations in the spec table. Touch targets ≥ 44px, visible focus, `aria-live="polite"` save status, Enter submits, `prefers-reduced-motion` disables transitions, true dark mode via existing tokens.
- Commit per task. Never commit credentials.

## Review Focus
- Refresh mid-wizard: resumes at the right step instead of restarting or re-creating things (`deriveStartStep`).
- A failed save (503/422) leaves the user on the same step with the message and their input intact.
- Zero-decimal currency (JPY) opening cash and fractional tax ("18.5") parse and save correctly.
- Non-owners, demo mode and merchants who already have products/orders are never redirected into the wizard.
- Logo upload returning `STORAGE_UNAVAILABLE` (staging has no media storage) shows a calm note and does not break saving the rest of the receipt details.

---

### Task 1: Progress and "where to change" helpers

**Files:**
- Create: `apps/web/src/features/onboarding/progress.ts`
- Test: `apps/web/src/features/onboarding/progress.test.ts`

**Interfaces:**
- Produces:
  - `type OnboardingFlag = 'finished' | 'skipped'`
  - `readFlag(orgId: string): OnboardingFlag | null`, `writeFlag(orgId: string, flag: OnboardingFlag): void`
  - `isOnboardingDone(i: { flag: OnboardingFlag | null; hasProducts: boolean; hasOrders: boolean }): boolean`
  - `type StepId = 'business' | 'tax' | 'products' | 'register' | 'ready' | 'receipts'`
  - `deriveStartStep(i: { hasProducts: boolean; hasActiveShift: boolean }): StepId` → `'ready'` if active shift, else `'register'` if products, else `'business'`
  - `type SettingsTab = 'business' | 'tax' | 'receipt' | 'stores' | 'team' | 'prefs'`
  - `settingsHref(tab: SettingsTab): string` → `/settings?tab=<tab>`; `parseSettingsTab(value: string | null): SettingsTab | null`

- [ ] **Step 1: Write the failing tests** in `progress.test.ts`: `isOnboardingDone` is false for `{flag:null,hasProducts:false,hasOrders:false}` and true when any of flag/products/orders is set; `readFlag` returns `null` before and `'skipped'` after `writeFlag('o1','skipped')`, and org `o2` is unaffected; `deriveStartStep({hasProducts:false,hasActiveShift:false})==='business'`, `({true,false})==='register'`, `({*,true})==='ready'`; `settingsHref('tax')==='/settings?tab=tax'`; `parseSettingsTab('receipt')==='receipt'`, `parseSettingsTab('nope')===null`, `parseSettingsTab(null)===null`.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web exec vitest run src/features/onboarding/progress.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `progress.ts` with the signatures above (tolerate `localStorage` throwing: treat as no flag).
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `git add apps/web/src/features/onboarding/progress*.ts && git commit -m "feat(onboarding): progress and settings-link helpers"`

### Task 2: Settings deep links (`/settings?tab=…`)

**Files:**
- Modify: `apps/web/src/features/merchant/Settings.tsx` (the `tab` state near line 394)

**Interfaces:**
- Consumes: `parseSettingsTab`, `SettingsTab` from Task 1.
- Produces: opening `/settings?tab=tax|receipt|stores|business|team|prefs` selects that tab; changing tabs updates the query string (`replace`).

- [ ] **Step 1: Implement** initial `tab` from `useSearchParams().get('tab')` via `parseSettingsTab` (default `'business'`), and `setTab` that also calls `setSearchParams({ tab }, { replace: true })`. Unknown values fall back to `business`. (Behaviour is covered end-to-end by Task 10's deep-link assertions because `Settings` needs the full session to render.)
- [ ] **Step 2: Run** `pnpm --filter @storefront/web typecheck` — expect no errors.
- [ ] **Step 3: Commit** `feat(settings): open a tab from ?tab=`

### Task 3: `WhereToChange` component

**Files:**
- Create: `apps/web/src/features/onboarding/WhereToChange.tsx`
- Test: `apps/web/src/features/onboarding/WhereToChange.test.tsx`

**Interfaces:**
- Consumes: `settingsHref`, `SettingsTab`.
- Produces: `WhereToChange(props: { items: ({ tab: SettingsTab; label: string } | { to: string; label: string })[]; note?: string })` rendering "Change this later in" followed by links, plus optional `note` (used for "Fixed after registration.").

- [ ] **Step 1: Write failing tests** (render inside `MemoryRouter`): with `[{tab:'tax',label:'Settings → Tax & rounding'}]` a link with that name has `href="/settings?tab=tax"`; with `{to:'/products',label:'Products'}` href is `/products`; `note` text is displayed; wrapper has `data-testid="where-to-change"`.
- [ ] **Step 2: Run** `vitest run src/features/onboarding/WhereToChange.test.tsx` — FAIL.
- [ ] **Step 3: Implement** the component with react-router `Link`s and muted styling class `ob-where`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(onboarding): WhereToChange`

### Task 4: Redirect gate

**Files:**
- Create: `apps/web/src/features/onboarding/useOnboardingGate.ts`
- Modify: `apps/web/src/App.tsx` (`HomeRedirect`)
- Test: `apps/web/src/features/onboarding/useOnboardingGate.test.tsx`

**Interfaces:**
- Consumes: `isOnboardingDone`, `readFlag` (Task 1); `useSession`; `api.listAllProducts()`, `api.listOrders({ storeId })`.
- Produces: `useOnboardingGate(): 'loading' | 'needed' | 'done'` — `'done'` for demo mode, non-owners, or no organization; `'loading'` while the two queries run; otherwise `isOnboardingDone(...) ? 'done' : 'needed'`. `HomeRedirect` navigates to `/setup` when `'needed'`, waits (render the existing splash) on `'loading'`.

- [ ] **Step 1: Write failing tests** (mock `../../state/session` like `Labels.test.tsx`; wrap in `QueryClientProvider`): returns `'done'` in demo; `'done'` for a manager; `'needed'` for an owner with no flag/products/orders; `'done'` with products; `'done'` with orders; `'done'` after `writeFlag(org,'skipped')`; `'loading'` until queries resolve.
- [ ] **Step 2: Run** `vitest run src/features/onboarding/useOnboardingGate.test.tsx` — FAIL.
- [ ] **Step 3: Implement** the hook (queries disabled unless live owner) and update `HomeRedirect` (remove the old "no stores" condition).
- [ ] **Step 4: Run** the test and `pnpm --filter @storefront/web typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(onboarding): redirect new owners into setup`

### Task 5: Wizard shell and visual system

**Files:**
- Create: `apps/web/src/features/onboarding/WizardShell.tsx`, `apps/web/src/features/onboarding/onboarding.css`
- Modify: `apps/web/src/main.tsx` or `App.tsx` (import the css where `app.css` is imported)
- Test: `apps/web/src/features/onboarding/WizardShell.test.tsx`

**Interfaces:**
- Produces: `WizardShell(props: { steps: { id: StepId; label: string }[]; current: StepId; doneIds: StepId[]; emailVerified: boolean; email: string; onSkipAll: () => void; children: ReactNode })`. Renders `Brand`, an `<ol aria-label="Setup progress">` ribbon (`aria-current="step"` on the current item, a check on done items), a quiet "Verify your email" chip when `emailVerified` is false, a "Skip setup" button, and a centered card (max-width 560px) around `children`.

- [ ] **Step 1: Write failing tests**: current item has `aria-current="step"`; done items carry `data-done="true"`; chip with the email is present only when unverified; "Skip setup" calls `onSkipAll`.
- [ ] **Step 2: Run** `vitest run src/features/onboarding/WizardShell.test.tsx` — FAIL.
- [ ] **Step 3: Implement** shell + `onboarding.css` (Warm Minimal: radial warm background from `.auth-wrap`, editorial heading size, 44px controls, entrance transition wrapped in `@media (prefers-reduced-motion: no-preference)`, dark mode via existing CSS variables, stacks on ≤640px).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(onboarding): wizard shell`

### Task 6: Steps 1–2 — business and tax

**Files:**
- Create: `apps/web/src/features/onboarding/steps/BusinessStep.tsx`, `apps/web/src/features/onboarding/steps/TaxStep.tsx`
- Test: `apps/web/src/features/onboarding/steps/BusinessTax.test.tsx`

**Interfaces:**
- Produces (both props include `api: Api; busy?: boolean; onDone: () => void; onBack?: () => void`):
  - `BusinessStep(props: { organization: Organization; store: Store })` → on submit calls `api.updateOrganization({ name })` and, if the store name changed, `api.updateStore(store.id, { name })`, then `onDone()`.
  - `TaxStep(props: { organization: Organization })` → fields: Default tax % (decimal text, 0–100), "Prices already include tax" switch, Cash rounding (select: None/0.05/0.10/0.50/1.00 expressed in minor units per currency), Tax ID / GSTIN / VAT (optional), Fiscal year starts (month select). Submit calls `api.updateOrganization({ defaultTaxRateBps, taxInclusive, cashRoundingMinor, taxId: taxId.trim() || null, fiscalYearStartMonth })`.
- Each renders `WhereToChange` with the spec's destinations (Business → `business` + `stores`, with note "Currency is fixed after registration."; Tax → `tax` + `business`).

- [ ] **Step 1: Write failing tests** (mock `Api` with `vi.fn()`): Business: name and store name prefilled; currency field disabled with the "Fixed after registration." text; submitting calls both methods with trimmed names; rejects empty name (button disabled). Tax: typing `18.5` saves `defaultTaxRateBps: 1850`; `101` shows "Enter a rate from 0 to 100" and does not call the API; empty tax ID saves `taxId: null`; when `updateOrganization` rejects with a 503 `StorefrontApiError`, the friendly message is shown, `onDone` is not called and inputs keep their values.
- [ ] **Step 2: Run** `vitest run src/features/onboarding/steps/BusinessTax.test.tsx` — FAIL.
- [ ] **Step 3: Implement** both steps using `Field`, `Input`, `Select`, `Switch`, `Button` from `@storefront/ui` and `describeError`. Show validation inline; `aria-live` status region for errors.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(onboarding): business and tax steps`

### Task 7: Steps 3–4 — products and register

**Files:**
- Create: `apps/web/src/features/onboarding/steps/ProductsStep.tsx`, `apps/web/src/features/onboarding/steps/RegisterStep.tsx`
- Test: `apps/web/src/features/onboarding/steps/ProductsRegister.test.tsx`

**Interfaces:**
- Consumes: `useCatalogImport`, `CatalogImportBody` (existing), `parseMajor`, `minorDigits`.
- Produces:
  - `ProductsStep(props: { api: Api; currency: string; locale: string; storeId: string; hasProducts: boolean; onDone: () => void; onBack: () => void })` — two choices: "Add one product" (name, price, optional barcode/SKU → `api.createProduct({ name, variants: [{ name, sku, barcode, priceMinor, currency, trackStock: false }] })`, adding another allowed) and "Import a spreadsheet" (existing import component, then `onDone`). "Skip for now" calls `onDone`. When `hasProducts` shows a success state with "Add more".
  - `RegisterStep(props: { api: Api; register: Register; currency: string; locale: string; onOpened: () => void; onBack: () => void })` — register name (prefilled; `api.updateRegister(register.id, { name })` only when changed), opening cash (`parseMajor`), submit calls `api.openSession({ registerId, openingCashMinor })` then `onOpened()`. Not skippable.
- `WhereToChange`: Products → `{to:'/products',label:'Products'}`; Register → `{tab:'stores',label:'Settings → Stores & registers'}` with note "Shifts are opened and closed from the register."

- [ ] **Step 1: Write failing tests**: adding "Mug" at "8.50" calls `createProduct` with `priceMinor: 850`; JPY (`minorDigits` 0) "500" → `priceMinor: 500`; invalid price blocks submit; Skip calls `onDone` without API calls; Register: unchanged name does not call `updateRegister`, changed name does; opening cash "3000" in INR → `openingCashMinor: 300000`; `openSession` rejecting keeps the step and shows the message; `onOpened` fires only on success.
- [ ] **Step 2: Run** `vitest run src/features/onboarding/steps/ProductsRegister.test.tsx` — FAIL.
- [ ] **Step 3: Implement** both steps (reuse existing field patterns from the old `Setup.tsx`; keep the import preview/commit flow and query invalidations for `products`, `categories`, `inventory`).
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(onboarding): products and register steps`

### Task 8: Ready screen, receipts step and the orchestrator

**Files:**
- Create: `apps/web/src/features/onboarding/steps/ReadyStep.tsx`, `apps/web/src/features/onboarding/steps/ReceiptsStep.tsx`
- Modify (rewrite): `apps/web/src/features/onboarding/Setup.tsx`
- Test: `apps/web/src/features/onboarding/Setup.test.tsx`

**Interfaces:**
- Consumes: Tasks 1, 3, 5, 6, 7; `ReceiptDesignerView`, `resizeLogo` (as `ReceiptSettings` in `Settings.tsx` uses them).
- Produces:
  - `ReadyStep(props: { onSell: () => void; onPolish: () => void })` — heading "You're ready to sell", primary "Ring your first sale", secondary "Polish your receipts (1 min)".
  - `ReceiptsStep(props: { api: Api; organization: Organization; stores: Store[]; onFinish: () => void })` — store address/phone/email/website, logo, header/footer via `ReceiptDesignerView`; on a `STORAGE_UNAVAILABLE` upload error shows "Logo uploads aren't available on this server yet. You can add one later in Settings → Receipts." and keeps everything else savable. `WhereToChange`: `receipt` + `stores`.
  - `Setup()` orchestrates steps `business → tax → products → register → ready → receipts`, starts at `deriveStartStep` (needs `listAllProducts` and `api.activeSession(registerId)`), writes `writeFlag(orgId, 'finished')` when the owner leaves from Ready/Receipts, `writeFlag(orgId, 'skipped')` on "Skip setup", then navigates to `/pos` (Ring first sale), `/` (Skip/Finish), and refreshes the session (`refresh()`). Demo mode still `Navigate`s to `/pos`.

- [ ] **Step 1: Write failing tests** (mock session + api): starts on Business for a fresh owner; starts on Register when products exist; starts on Ready when `activeSession` returns a session; completing all four steps reaches Ready and does not set a flag until the user chooses; "Ring your first sale" navigates to `/pos` and stores `finished`; "Skip setup" stores `skipped` and navigates to `/`; Receipts upload rejecting with code `STORAGE_UNAVAILABLE` shows the note and "Save" still calls `updateOrganization`.
- [ ] **Step 2: Run** `vitest run src/features/onboarding/Setup.test.tsx` — FAIL.
- [ ] **Step 3: Implement** the three files; remove the old create-store/create-register steps and the tax banner; keep the loading state and error handling pattern from the old `Setup.tsx`.
- [ ] **Step 4: Run** the test plus `pnpm --filter @storefront/web typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(onboarding): ready screen, receipts step and wizard orchestrator`

### Task 9: "Getting started" checklist on the dashboard

**Files:**
- Create: `apps/web/src/features/onboarding/GettingStarted.tsx`
- Modify: `apps/web/src/features/merchant/Overview.tsx` (render it at the top for owners)
- Test: `apps/web/src/features/onboarding/GettingStarted.test.tsx`

**Interfaces:**
- Produces: `GettingStarted(props: { items: { id: 'verify' | 'products' | 'receipts' | 'team' | 'printer'; done: boolean; label: string; to: string }[]; orgId: string })` rendering only not-done items as links, a dismiss button storing `storefront-getting-started-dismissed:<orgId>`; renders nothing when everything is done or dismissed. `Overview` builds the items (verify = `me.user.emailVerified`, products = any product, receipts = organization `receiptTemplate` set, team = more than one member is not queried — treat as always pending until dismissed, printer = always pending until dismissed; destinations `/settings?tab=…`, `/products`).

- [ ] **Step 1: Write failing tests**: not-done items render as links with their `to`; done items are hidden; dismiss hides it and persists across re-render; empty/all-done renders nothing.
- [ ] **Step 2: Run** `vitest run src/features/onboarding/GettingStarted.test.tsx` — FAIL.
- [ ] **Step 3: Implement** the component and wire it into `Overview`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(onboarding): getting-started checklist`

### Task 10: End-to-end, accessibility and visuals

**Files:**
- Create: `apps/web/e2e/onboarding.spec.ts`
- Modify: `apps/web/e2e/fixtures/mock-api.ts` (add routes needed by the flow: registers list/PATCH, products POST/list, register-sessions open/active, organization PATCH echo)

**Interfaces:**
- Consumes: `createMockApi`, the axe pattern in `e2e/responsive-a11y.spec.ts`.

- [ ] **Step 1: Write the spec**: a new live owner with no products signs in and lands on `/setup` (not the dashboard); completes Business (renames store), Tax (18.5 → request body has `defaultTaxRateBps: 1850`), Products (adds a Mug at 8.50), Register (opens with 3000 → `openingCashMinor: 300000`), sees "You're ready to sell"; each step shows its `where-to-change` links and the Tax link navigates to `/settings?tab=tax` with the Tax tab selected; a returning owner with products visits `/` and is **not** redirected; keyboard-only run (Tab/Enter) completes the Business step; axe finds no violations on every step in light and dark; a 390px viewport screenshot has no horizontal scroll (`scrollWidth <= innerWidth`); `reducedMotion: 'reduce'` run shows no transition on the card.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web exec playwright test e2e/onboarding.spec.ts --trace off` — expect FAIL until fixtures are extended, then PASS after Step 3.
- [ ] **Step 3: Extend the mock API** just enough for the spec; re-run until PASS.
- [ ] **Step 4: Run the whole suite**: `pnpm typecheck && pnpm test && pnpm build` — expect all green. Capture screenshots of each step (light, dark, phone) into `docs/screenshots/onboarding-*.png` using the existing screenshot spec helper.
- [ ] **Step 5: Commit** `test(onboarding): e2e, a11y and screenshots`

### Task 11: Docs and PR

**Files:**
- Modify: `docs/api-contract.md` is **not** changed (no contract edits); add a short section to `docs/visual-polish.md` describing the onboarding flow and how to reset it (`localStorage.removeItem('storefront-onboarding:<orgId>')`).

- [ ] **Step 1: Write the doc section** and link the design doc.
- [ ] **Step 2: Push and open a draft PR** describing scope, tests run, screenshots, and the known risks from the spec (device-scoped skip flag; logo needs media storage).
- [ ] **Step 3: Commit** `docs(onboarding): flow and reset instructions`

---

## Self-review notes
- **Spec coverage:** redirect + done rule (Tasks 1, 4); every step and its "change later" destinations (3, 6, 7, 8); optional receipts incl. logo 503 (8); resume (1, 8); checklist (9); deep links (2); visuals/a11y/dark/motion/mobile (5, 10); testing (all). Non-goals respected: no API changes, no sample data, no team/printer/PIN steps.
- **Type consistency:** `StepId`, `SettingsTab`, `OnboardingFlag`, `deriveStartStep`, `settingsHref` are defined once in Task 1 and only consumed afterwards.
- **Known simplification (flagged):** the "team" and "printer" checklist items stay pending until dismissed because the app has no cheap "is this set up" signal; the design allowed that.
