# Guided onboarding ("Welcome" flow) — design

Status: approved in conversation 2026-12-23 (approach and flow); the redirect/completion rule and the `/setup` route name are my calls for review. Owner: PR-B (apps/web only).

## Intent
A new owner who has just signed up lands on a bare dashboard and is confused. Replace that with a short, beautiful, guided flow that leaves them **ready to sell within ~2 minutes**, then optionally **ready to print real receipts**. Every detail the platform can store about the business is collected somewhere in the flow, and every step tells the owner where to change it later.

## Goals
- Every new live owner is routed into the flow until they finish or skip it.
- "Ready to sell" = business + tax basics saved, at least one product (or an explicit skip), register named, first shift open.
- "Ready for receipts" (optional, after the ready moment) = address, phone/email/website, logo, header/footer, tax ID, with a live receipt preview.
- Each step shows a "Change this later in Settings → X" line with a working deep link.
- Warm Minimal visual system, true dark mode, keyboard-first, reduced-motion safe, WCAG AA, phone/tablet/desktop.
- Resume after refresh: progress derives from server state; only "skipped" lives on the device.

## Non-goals
- No new API fields, migrations or contract changes (PR-A owns those). Anything not persisted today is not collected.
- No billing/plan upsell, team invitations, printer pairing or PIN setup inside the wizard (these appear on the dashboard "Getting started" checklist).
- No demo/sample products in live mode (demo data must never mix with real data).

## Anti-goals
- A long form wall; a flow that blocks selling because an optional field is empty; any step that pretends something saved when it did not.

## Facts the design rests on (verified in the repo)
- A 6-step `/setup` wizard exists (`features/onboarding/Setup.tsx`) but `HomeRedirect` (`App.tsx`) only sends owners there when the org has no stores. Signup now creates a store and register, so it is never shown.
- Signup copies the business name into the store name (`api/live.ts` register).
- Currency is fixed at registration (shown read-only).
- Org fields writable via `PATCH /organization`: name, defaultTaxRateBps, taxInclusive, cashRoundingMinor, taxId, fiscalYearStartMonth, receiptHeader, receiptFooter, receiptTemplate (includes logoAssetId and storeContact phone/email/website). Stores accept name, address, code. Registers accept name.
- Logo upload needs R2 (`MEDIA`). Staging has no `MEDIA` binding, so uploads return 503 `STORAGE_UNAVAILABLE`. The step must degrade gracefully.
- `me.user.emailVerified` exists; the shell already shows a verify banner.

## Flow
```
Welcome ─ 1 Your business ─ 2 Tax & rounding ─ 3 Products ─ 4 Open register ─ ✓ You're ready to sell
                                                                               └─ (optional) 5 Receipts
```
| Step | Collects | "Change later" line |
|---|---|---|
| 1 Your business | Business name (prefilled), store name (prefilled, editable), currency (locked, explained) | Settings → Business · Settings → Stores & registers. Currency cannot be changed after registration. |
| 2 Tax & rounding | Default tax %, prices include tax, cash rounding, tax ID / GSTIN / VAT (optional), fiscal-year start month | Settings → Tax & rounding · Settings → Business |
| 3 Products | Add one (name, price, optional barcode/SKU), or import a spreadsheet/CSV (existing import component), or skip | Products page (add, import, edit anytime) |
| 4 Open register | Register name, opening cash count | Settings → Stores & registers (name). Shifts are opened/closed from the register. |
| Ready | Celebration; primary "Ring your first sale" → /pos; secondary "Polish your receipts" | — |
| 5 Receipts (optional) | Store address, phone, email, website, logo (when storage is available), header/footer text, live preview | Settings → Receipts · Settings → Stores & registers (address) |

Rules:
- Back and Skip are always available except where a step is required to sell (4). Skipping 3 is allowed; the register then shows its empty-catalog state with a clear "Add products" action.
- Each step saves through the real API on Continue (no local fake state). Errors use the existing friendly-error banner; nothing advances on failure.
- A step already satisfied by server state shows a success state with "Edit" instead of a blank form.
- Redirect (builder-resolved call, marked as mine): keep the existing route `/setup`. From `/` only (deep links such as /pos still work), live-mode **owners** are sent to `/setup` unless onboarding is *done*. Done = the owner pressed Finish or Skip-all on this device for this organization, **or** the organization already has any product or order (so existing merchants are never forced through it). Skips are stored per organization in local storage.
- Dashboard shows a dismissible "Getting started" checklist for anything skipped (verify email, add products, receipts, invite team, pair printer).
- The verify-email notice appears as a quiet chip in the wizard header and never blocks.

## Visual direction
Full-screen Warm Minimal canvas; centered card max 560px; large editorial heading, one sentence of help, generous spacing; a slim progress ribbon with step names (done = check, current = accent); soft entrance transition (disabled under `prefers-reduced-motion`); receipts step has a two-column form + receipt preview that stacks on phones; true dark mode via existing tokens; 44px touch targets; visible focus; `aria-live` status for saves; Enter submits, Esc never discards.

## Approaches considered
1. **Rework the existing `/setup` wizard in place and fix the redirect** (chosen): reuses working API calls and the import component; smallest surface; lets us delete dead steps (create store/register).
2. New separate onboarding module alongside `/setup`: duplicates logic, leaves dead code.
3. Checklist-only dashboard (no wizard): least code but keeps the "dropped on a dashboard" problem the owner reported.

## Testing
Component tests per step (saves, error, resume, skip, deep links), redirect tests, and Playwright e2e against the mock API for the full path in light and dark, keyboard-only, and phone viewport; axe checks. Live-API behaviour (logo 503) covered by a mocked-error test.

## Risks and notes
- "Complete" is device-scoped for skips; a second device will offer the wizard again until the data-derived completion is true.
- Logo and R2 must be provisioned for the logo field to work on staging.
- Needs an API-side "onboarding completed" flag if cross-device persistence is wanted later (PR-A, out of scope).

## Left to the builder
Exact copy, illustration/motion details, component composition, and the checklist item list order.
