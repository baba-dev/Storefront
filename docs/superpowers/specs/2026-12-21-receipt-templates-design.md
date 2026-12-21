# Receipt templates and designer — design

Date: 2026-12-21 · Status: awaiting approval

## Intent

A merchant should be able to make receipts look like their own business, and
to issue a detailed, all-in-one receipt/invoice, without code or support.
Today there is one fixed layout; settings only expose a header and footer.

## Goals

- Three selectable presets, switchable at any time and applied to every output:
  1. **Simple** — today's receipt: monochrome, monospace, compact. Default for
     every existing organization, so nothing changes until a merchant opts in.
  2. **Beautiful** — colour accent, product thumbnails, short product
     description, modern web font. Colour/A4/screen/PDF; thermal gets a mono fallback.
  3. **Detailed Invoice** (our choice) — A4 tax-invoice: store + customer
     blocks, tax breakdown table, per-line warranty, terms, signature lines.
- Configurable content: store details (name, address, phone, email, website,
  tax ID), logo, warranty text, terms/notes, thank-you footer, optional
  signature area (customer and/or authorised signatory), QR to the private
  receipt link.
- Section toggles (images, descriptions, SKU, tax breakdown, payments,
  customer, QR, warranty, signature) and an accent colour for Beautiful/Detailed.
- Live preview in Settings using sample data, with a paper selector.
- One render pipeline feeding on-screen preview, browser print/PDF, plain-text
  share, private share page, gift receipt and ESC/POS.

## Non-goals

- A free-form drag-and-drop layout builder or custom HTML/CSS.
- Per-register templates; multi-language receipts; email-HTML receipts.
- Colour on ESC/POS thermal printers.
- Retroactively restyling old receipts' *data* (a reprint uses the order's
  stored data; styling is the current template — see Constraints).

## Anti-goals (failure even if it "works")

- Any preset or toggle that hides the DEMO flag, the provisional label, or
  refund/return lines.
- Merchant text injected as HTML (XSS) on the private share page or print.
- A template change that breaks gift receipts (they must stay price-free).
- Logo/image loading that blocks or breaks printing when offline.

## Constraints

- Server (API, migrations, Zod/contracts) is PR-A's area (`CLAUDE.md`). This
  work needs **contract changes that must be reported and agreed**; the web
  side builds against `docs/api-contract.md`, with demo mode seeded locally.
- Live mode uses real data; the template is merchant configuration, not
  financial state, so demo-mode storage is acceptable for it.
- Receipt data must stay server-sourced. Template only controls presentation.
- Media uploads exist (`POST /media`, PNG/JPEG/WebP ≤ 2 MB, R2) but
  `GET /media/:id` requires a session. The public share page (`/shared-receipt`,
  no session) cannot fetch it, so the share snapshot must embed what it needs.
- Offline: logo and product thumbnails must come from the local cache or be
  skipped gracefully; the receipt prints without them.
- Thermal output is text/ESC-POS; logo only as a rasterised 1-bit bitmap.
- Serial warranty tracking exists (`warranty_expires_at` per serial,
  migration 0045); per-line warranty text can use it rather than free text.

## Approaches considered

1. **Preset + config JSON, one shared renderer (chosen).** Org stores
   `receiptTemplate` JSON (preset id, toggles, accent, texts, logo asset id,
   signature settings). A pure `resolveReceiptView(receipt, template)` builds a
   structured model; thin renderers turn it into React/HTML, plain text and
   ESC/POS. Trade-off: one more layer, but one place for rules, and all outputs
   stay consistent.
2. **Three hard-coded components with props.** Fastest, but toggles and
   ESC/POS/text duplicate per preset, and drift is guaranteed.
3. **Free-form block builder.** Most flexible; far larger, hard to keep
   accessible/print-safe, and not what was asked.

## Design

### Template model (shared type, validated by Zod in contracts)

```
ReceiptTemplate {
  version: 1
  preset: 'simple' | 'beautiful' | 'detailed'
  accent: '#rrggbb'                      // clamped for print contrast
  logoAssetId: string | null
  show: { logo, storeContact, taxId, customer, sku, productImage,
          productDescription, taxBreakdown, payments, qr, warranty, signature }
  texts: { header, footer, warrantyNotes, terms }       // plain text, length-capped
  signature: { customer: boolean, authorised: boolean, label? }
  paper: { default: 'thermal' | 'a4' }
}
```
Missing/unknown fields fall back to preset defaults, so adding fields later is
safe. Invalid accent or oversized text is rejected server-side.

### Store details

- Organization-level template (preset, texts, logo, toggles) — **assumed
  org-wide** (your reply didn't specify per-store; per-store overrides are out
  of scope for v1 and cheap to add later).
- Store contact (phone, email, website) lives on the existing **store** record
  next to `address`, so multi-store merchants print the right number per store.
- Tax ID stays on the organization.

### Renderer

`lib/receipt/` (web): `model.ts` (template + receipt → sections), `html.tsx`
(React, CSS-variable themed, three style sheets), `text.ts` (replaces
`receipt-text.ts` logic), `escpos.ts` consumer. `ReceiptView` becomes a thin
wrapper. Gift receipt keeps its own whitelist path and ignores product images
and prices regardless of preset.

Fonts: Beautiful uses a bundled variable web font (self-hosted via the build,
no third-party request; falls back to system sans). Colour print uses
`print-color-adjust: exact`; accent text is contrast-checked against white.

### Settings UI ("Receipt designer")

Replaces the current panel in `Settings.tsx` (`ReceiptSettings`): preset cards
with thumbnails; store details form; logo upload (client-side resize to ≤ 400px
wide before upload; reuses `POST /media`); section toggles; text fields with
counters; accent picker with contrast warning; signature options; live preview
with Thermal/A4 switch and "Print test receipt". Permission: same as current
receipt settings (owner/manager). Keyboard and WCAG: labelled fields, visible
focus, preview is `aria-hidden`-free but labelled.

### Server contract changes to request from PR-A

1. `organizations.receipt_template` (JSON text) + exposure on `/organization`
   and `Receipt.organization`.
2. `stores.phone/email/website` (and exposure in receipt `store`).
3. Receipt line additions: `imageUrl`/`imageDataRef` and `shortDescription`
   (from product), `warrantyExpiresAt` per serial (already stored).
4. Public share snapshot embeds the template, a small inlined logo, and line
   thumbnails/description, since the public page has no session.
5. Logo as an org-owned media asset readable for receipts (or inlined at
   snapshot time).

### Data flow

Settings save → template stored on org → `GET /orders/:id/receipt` returns
order + store + org (with template) → web resolves view → preview/print/text/
ESC-POS/share. Offline: last-fetched template and logo cached with the
organization bootstrap; if absent, fall back to Simple.

### Error handling

Logo upload failure keeps the previous logo and shows the error. Image load
failure in a receipt hides that image, never the line. Template fetch failure
falls back to Simple with no user-visible breakage.

## Testing

- Unit: model resolver per preset/toggle; text and ESC/POS output; gift
  receipt never shows price/image; DEMO/provisional flags always present;
  plain-text escaping; accent clamp.
- Component: Designer form, preview updates, upload errors.
- Playwright: choose each preset, print preview per paper size (screenshot),
  demo vs live, offline print, a11y smoke, share page renders template safely.
- Visual snapshots at thermal and A4 for each preset, light and dark UI.

## Phasing (for the plan)

1. Contract + types + demo-mode storage + resolver and Simple parity (no visual change).
2. Beautiful and Detailed renderers, print CSS, text/ESC-POS parity.
3. Designer UI, logo upload, preview.
4. Live API wiring once PR-A lands the contract; share-page snapshot.
5. Tests, docs, visual QA.

## Left to the builder

Exact colours, spacing and font choice within "Warm Minimal"; thumbnail size;
QR library choice (smallest bundle); default texts; exact Zod length caps.

## Calls made without you (flagged)

- Organization-wide template; store-level phone/email/website only.
- Third preset is Detailed Invoice.
- Existing orgs default to Simple, unchanged.
- Self-hosted web font, no third-party font request.
- Templates apply to reprints of old orders using today's style.
