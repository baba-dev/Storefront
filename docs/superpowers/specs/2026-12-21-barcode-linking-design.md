# Barcode linking, camera scanning and labels — design

Date: 2026-12-21 · Status: awaiting approval · Owner: PR-B (web). Server items are a request to PR-A.

## Intent

Every physical unit on the shelf must resolve to exactly one catalog entry, whichever way its
barcode got there:

1. **Manufacturer barcode** — the product already carries one; the shop links it to its catalog entry.
2. **Store barcode** — the shop generates its own code and prints/sticks the label.

Today the register can scan (keyboard-wedge only), the API can store one primary code plus up to
20 alternates per variant, and a modal "label studio" can generate and print codes. What is missing
is the *workflow*: nothing lets a shop link an unknown manufacturer barcode, scanning only works at
the register, phones/tablets cannot scan, and generated codes can be mistaken for scale labels.

## Goals

- **G1 Linking:** any scan of an unknown code, anywhere, offers one short flow to attach it to an existing
  product or create a product with that code. Linking an item must take under ~10 s and never block a sale.
- **G2 Scan anywhere:** one scanner service (wedge + camera) that every page can subscribe to.
- **G3 Phone/tablet camera scanning:** works in the installed PWA and the browser, with a fallback for
  browsers without a native detector (iPhone/iPad Safari).
- **G4 Labels page:** printing labels moves from a modal to a dedicated route, `/labels`.
- **G5 Collision fix:** generated codes can never be read as a weighing-scale label, and an exact catalog
  match always beats scale-label parsing.
- **G6 Product form:** scan, generate, validate, deduplicate, alternates and preview, inline.

## Non-goals

- Linking by QR codes, 2D/GS1 DataMatrix or GS1 AI parsing (batch/expiry in codes). Only 1D retail codes.
- Bulk auto-linking from a spreadsheet (the existing catalog import already takes a barcode column).
- A persisted "unlinked scans" queue or a cashier-side catalog write path. Cashiers never write the catalog.
- Rewriting or re-issuing codes already printed. Existing codes keep working forever (see Legacy codes).
- Registering GS1 prefixes or issuing real GTINs for merchants.

## Anti-goals (a failure even if it "works")

- Silently altering a catalog identifier (existing invariant in `barcode.ts`: never repair or pad a code).
- A scan that adds the wrong product, or any ambiguity resolved by guessing. Ambiguous means stop and say so.
- A linking flow that interrupts an in-progress sale, or any local fake state for catalog writes in live mode.
- Camera frames leaving the device, being stored, or the camera staying on after it is dismissed.
- Demo mode links/generates in a way that could leak into real data (it uses the existing labelled demo service).

## Constraints

- **Ownership (CLAUDE.md / AGENTS.md):** PR-B owns `apps/web/**` and `packages/ui/**`. The generator
  (`packages/domain`), lookup/validation/audit (`apps/api`) and any new endpoint belong to PR-A. This design
  therefore ships all web behaviour working against the *existing* API, plus a contract-change request
  `docs/handoffs/pr-b-barcode-request.md`. Web code degrades gracefully until PR-A lands each item.
- **Live mode** uses the real session and API for every catalog write; offline disables linking (reads still work).
- **Permissions:** linking/generating/creating needs `catalog:write` (owner, manager, inventory role).
  The server remains the authority; UI hides what a role cannot do.
- **Camera** requires a secure context (HTTPS or localhost) and user permission; the deployed
  `Permissions-Policy` header must not deny `camera` for the app's own origin (verify in deploy config).
- WCAG-friendly: all scanner UI keyboard operable, focus-trapped when modal, status never colour-only,
  touch targets at least 44 px, live-region announcements for scan results.

## Approaches considered (decisions made)

| Topic | Chosen | Rejected and why |
|---|---|---|
| Scan architecture | One `ScanProvider` in the app shell; pages register handlers | Per-page copies of `useScanner` (drift, no global fallback); command-palette-only (not hands-free) |
| Camera engine | Native `BarcodeDetector` first, lazy ZXing fallback | ZXing only (larger, slower everywhere); native only (iOS Safari has none) |
| Linking | One `LinkSheet` used everywhere, plus a "Link mode" loop on `/labels` | Product-form-only (slow, wrong place when the scan happens at a shelf or register) |
| Generated code | `SF`-prefixed Code 128 | EAN-13 with another prefix: all `2x` are scale-reserved, `98x/99x` are coupon/refund, so no safe EAN-13 range exists |

## Design

### 1. Code identity (unchanged rules, stated once)

- A *code* is 1–80 printable ASCII characters, trimmed. Scanner noise is stripped before use:
  control characters (CR, LF, TAB, STX/ETX), and a leading AIM symbology identifier (`]E0`, `]C0`, …).
- Identity key = existing `scanCodeKey`: lowercased, UPC-A equals zero-prefixed EAN-13, nothing else is merged.
  Two variants can never share a key in one organization (server trigger `variant_scan_codes_guard`).
- A variant has `barcode` (main) and up to 20 alternates. SKU also resolves as a scan code.

### 2. Classifying a code (`classifyCode(code, ctx) → CodeInfo`, pure, web `lib/scan/classify.ts`)

```
if not valid shape                      → { kind:'invalid', reason }
if isValidEan13(code):
    if code starts with '2' and matches a weighted-scale label shape → { kind:'scale-like' }   // see below
    else                                                              → { kind:'ean13' }
else if isValidUpcA | isValidEan8                                     → { kind:'upca' | 'ean8' }
else if /^SF[0-9A-HJKMNP-TV-Z]{8}[0-9A-HJKMNP-TV-Z]$/ and checkChar ok → { kind:'store' }
else if /^20\d{11}$/ and valid                                        → handled above (legacy store)
else if numeric 8/12/13 digits (bad check digit)                      → { kind:'numeric-bad-check' }  // prints as Code 128, warn
else                                                                  → { kind:'code128' }
```

A code is `scale-like` when it is a valid EAN-13 whose first digit is `2` **and** its digits 3–7 equal the PLU of
any active weighted variant in the loaded catalog (or, when the catalog is not fully loaded, it merely starts
with `2`, shown as a *warning* not an error). `scale-like` codes cannot be linked as a product barcode
(`RESERVED_CODE`): a scale label for a weighed item is printed by the shop's scale and is never a product barcode.
Legacy store codes are valid EAN-13 starting `20` that this app generated (they remain linkable/usable; only a
warning is shown).

### 3. Scan service (`apps/web/src/lib/scan/`)

```
ScanProvider (in AppShell)
  sources:  WedgeSource (generalised useScanner)   CameraSource (see §4)   ManualSource (ScanInput Enter)
  registry: stack of handlers { id, priority, modal, accepts(code)?, onScan(result) }
  dispatch(rawCode, source):
      code = normalise(rawCode)                    // §1; empty/invalid → announce + toast, stop
      if source==='camera' and isDuplicate(code, now): stop      // same code within 1500 ms is the same frame
      handler = topmost handler (modal handlers first, then highest priority) that accepts
      handler?.onScan({ code, source, resolve })   // handler decides what the scan means
      else default handler (find-product, §7)
```

Rules:
- **Wedge capture** keeps today's heuristics (keys ≤ 80 ms apart, Enter terminates, min length 4) but is
  no longer register-only: it listens whenever focus is not in an editable field. A text field opts in to
  scanning with `<ScanInput>`: Enter in the field commits, exactly as a scan would.
- **Overlays:** today any open dialog silences the scanner. New rule: a *modal* handler (the product form's
  barcode field, `LinkSheet`) receives scans and non-modal handlers are suspended while one exists; dialogs
  that do not register a handler still silence the scanner, so the register's pay/close dialogs are unchanged.
- **Resolution** (shared by all handlers, `resolveScan(code, ctx) → ResolveResult`):

```
1. local:  hits = indexedExactMatches(scanIndex, code)         // SKU, barcode, alternates by scanCodeKey
           hits.length === 1 → {found}      hits.length > 1 → {ambiguous}      hits.length === 0 → continue
2. online? no → {unknown, offline:true}     // never invent a result; offline miss means "not in cached catalog"
3. server, strictly in this order (stop at first answer):
     a. serial lookup  /inventory/serials/lookup      (exact unit, binds serial to sale)
     b. exact code     /variants?barcode=             (primary/alternate/SKU)    <-- moved BEFORE scale
     c. scale label    /inventory/scale-lookup        (only if a and b missed and code is valid EAN-13 starting 2)
4. none → {unknown}
```

Step 3b before 3c is the web-side half of the collision fix and needs no server change. An in-flight lookup
guard (existing `pendingLookup` behaviour) is kept: a second scan during a lookup is rejected with a visible
"verifying previous code" message, never queued silently.

### 4. Camera scanning (`components/scan/CameraScanner.tsx`, `lib/scan/camera/`)

Entry points: a scan button in the app top bar (all pages, shows only when `navigator.mediaDevices.getUserMedia`
exists and secure context), and in `ScanInput` (single-shot).

```
open(mode: 'single' | 'continuous')
  stream = getUserMedia({ video: { facingMode:{ideal:'environment'}, width:{ideal:1280}, height:{ideal:720} } })
          — denied/none/insecure → explain how to fix, never a blank viewfinder; wedge input still works
  engine = window.BarcodeDetector && formats ⊇ {ean_13,ean_8,upc_a,upc_e,code_128}
           ? NativeEngine : (await import('./zxing-engine'))      // lazy; ~one-time download, precached by the SW
  loop every ~100 ms while video.readyState>=2 and tab visible:
      raw = engine.detect(video)                  // ROI = centre 80% of frame to speed up and reduce stray reads
      if raw agrees with the previous read (2 consecutive identical reads) → confirmed
        (EAN/UPC reads also pass their own check digit; a read failing it is dropped)
      confirmed → feedback(vibrate 40 ms, scan beep when pref on, aria-live "Scanned <code>") → dispatch(code,'camera')
      single mode: close + stop tracks.   continuous: keep open, same code re-armed after 1500 ms.
  close: stop every track, release video, cancel loop. Also on route change, tab hidden, and unmount.
```

- Torch toggle and zoom slider appear when `track.getCapabilities()` reports them.
- Continuous mode docks as a small viewfinder (bottom sheet on phones, side panel on tablets) so the cart
  or count list stays visible; single mode is a full dialog.
- Frames are processed on the device only; nothing is uploaded or persisted.
- ZXing (`zxing-wasm` reader, lazy chunk; `@zxing/library` pure-JS is the fallback if wasm precaching proves
  awkward) and its wasm file are added to the service-worker precache so camera scanning works offline.

### 5. Linking workflow (`features/barcodes/LinkSheet.tsx` + `linkCode`)

Trigger: any `resolveScan` result of `{unknown}` where the user may write the catalog and is online.

```
UI — bottom sheet on phone, side dialog on desktop            Keyboard: type to search, ↑↓, Enter links, Esc closes
┌ Code not in your catalog ─────────────────────────────┐
│  4006381333931   EAN-13 · valid                       │   ← CodeInfo chip (§2)
│  [ Find a product…                               🔍 ] │   ← combobox: name / SKU / barcode, recents first
│    Blue mug 350 ml      SKU MUG-350   no code         │
│    Blue mug 500 ml      SKU MUG-500   8901234…        │
│  ─────────────────────────────────────────────────    │
│  [ + Create new product with this code ]  [ Cancel ]  │
└───────────────────────────────────────────────────────┘
```

`linkCode(code, variant)`:
```
1. info = classifyCode(code); info.kind in {invalid, scale-like} → refuse with the reason.
2. role = variant.barcode ? 'alternate' : 'main'          // no choice to make; "Make main" lives in the product form
3. if role==='main'      → PATCH /variants/:id { barcode: code }
   if role==='alternate' → POST  /variants/:id/barcode-aliases { barcode: code, format: 'auto' } (limit 20, idempotent)
4. error SCAN_CODE_CONFLICT → show "Already used by <product>" with a link to it; SCAN_ALIAS_LIMIT → say so.
5. success → invalidate products/catalog queries, update the local scan index and the offline catalog cache,
   toast "Linked to <product> as <main|alternate> code", announce it, then REPLAY the original scan into the
   handler that triggered it (at the register the product is now added to the cart; on Products it opens).
```
- **Create new product:** navigates to `/products?new=1&barcode=<code>&return=<path>`; the product form opens with
  the code prefilled, and on save returns to `return` and replays the scan.
- **Register behaviour:** never opens the sheet over a sale. An unknown code shows a persistent toast
  "Not in catalog · [Link…]" (button only for users with `catalog:write`; cashiers see "Ask a manager to link it").
  The manager link action opens the sheet after a manager override if the signed-in user lacks permission, using the
  existing `ManagerOverrideDialog`/override-token path, so the sale is not blocked and no catalog write bypasses the server.
- **Link mode** (on `/labels`): a loop — scan unknown code → pick product → saved → camera/wedge ready again —
  with a running tally. Built from the same `LinkSheet` in a docked, auto-reopening form.
- Idempotent: re-linking the same code to the same variant returns success without changing data.
- Removing an alternate or demoting a main code asks for confirmation and states that already-printed labels
  *stop* scanning (removal) or *keep* scanning (demotion to alternate).

### 6. Generated store codes (G5)

Format: `SF` + 8 Crockford-base32 data characters + 1 check character (11 characters, Code 128).
Alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ` (no I L O U). Data characters are 40 random bits from
`crypto.getRandomValues`, rejection-sampled so there is no modulo bias. Check character = Luhn mod-32 over the data
characters, so a mistyped code is rejected at entry. Example: `SF7K4Q9M2XB`.

```
generateStoreCode(): data = 8 unbiased base32 chars; return 'SF' + data + luhn32(data)
```
- Cannot be a valid EAN/UPC (letters), cannot start with `2`, cannot match scale parsing, contains no characters
  that Code 128 B cannot encode, and is case-insensitive-safe under `scanCodeKey`.
- Uniqueness is the database's job. Generation retries up to 5 times on conflict (existing server behaviour).
- Label width: 11 characters is ~156 modules; at 0.25 mm that needs about 44 mm with quiet zones. The existing
  `problem()` guard already tells the user to pick a wider label; the 38 mm preset is flagged for these codes.
- **Legacy codes:** the old `20…` EAN-13 codes stay valid for scanning and printing. With the exact-first lookup
  they can no longer be hijacked by a PLU. The product form shows "Legacy store code" and an **Upgrade** action
  that adds a new `SF` code as main and keeps the old one as an alternate, so labels already on shelves keep scanning.
- Until PR-A exports `generateStoreCode` from `@storefront/domain` and uses it in `/variants/:id/barcode/generate`,
  the web generates with a local mirror (`apps/web/src/lib/scan/store-code.ts`), used by the demo service and by
  unsaved product forms; the live generate endpoint keeps its current behaviour until the server change merges.

### 7. Scan everywhere — what a scan means per page

| Page / context | Found | Unknown |
|---|---|---|
| `/pos` register | add to cart (existing logic; serial/weighted rules intact) | persistent toast with **Link…** (§5) |
| Product form open | fills the focused variant's barcode field; duplicate/valid check runs | n/a (it is the target) |
| `/products` | opens that product; selects its variant | `LinkSheet` |
| `/inventory` | filters to and highlights the row | `LinkSheet` |
| Stock count (open count) | +1 to that line's counted quantity, with Undo toast | toast with **Link…** |
| Purchase order receive | +1 received on the matching line; not on this PO → warning, no change | toast with **Link…** |
| `/labels` | adds 1 copy to the print queue (Link mode: link flow) | `LinkSheet` |
| Any other page (default handler) | navigate to `/products?focus=<variantId>` | `LinkSheet` |

Anything outside this table (settings, reports, customers…) uses the default handler; scans while typing in an
ordinary text field are never intercepted.

### 8. Labels page (G4)

- New route `/labels`, nav item "Labels" in the catalog group, new `RouteKey 'labels'`, visible to roles with
  `catalog:read`; link/generate controls need `catalog:write`.
- Layout: left = picker (search, filters *All / No barcode / Legacy code*, 50-row pages) and queue with copies;
  right = sticky preview, paper preset, symbology, show price/SKU, Print / Download SVG. Print uses the existing portal
  and print CSS (`.sf-l2-print`), moved from the dialog component into `features/labels/`.
- Handoff from Products ("Print labels"): `navigate('/labels', { state: { variantIds } })`; for deep links or reload it
  falls back to `?ids=` (max 50) or a `sessionStorage` key for larger selections. The old `BarcodeLabelStudio` dialog
  is deleted, not kept alongside.
- A variant without a code in the queue shows an inline **Generate store code** button (existing endpoint).
- Batch limit stays 200 labels; the print job's problems (missing/invalid codes, too-narrow label) block printing with
  a visible explanation, as today.

### 9. Product form (G6) — per variant

```
Barcode ─────────────────────────────────────────────
[ 4006381333931        ]  [📷 Scan] [✨ Generate]       EAN-13 ✓ valid
 Alternate codes: (8901234567890 ✕ Make main) (SF7K4Q9M2XB ✕)  [+ Add]
 ┌ preview ───────┐   [Print label →]
 │ ▌▌ ▌▌▌ ▌ ▌▌ ▌  │
 └────────────────┘
```
- `ScanInput` accepts typing, wedge Enter and camera; trims and normalises; never mutates the value the user typed
  beyond trimming and noise stripping.
- Status chip (text + icon, not colour alone) from `classifyCode`: *Valid EAN-13/UPC-A/EAN-8*, *Store code*,
  *Check digit wrong — will print as Code 128* (warning), *Legacy store code* (+ Upgrade), *Looks like a scale label —
  not allowed* (error, blocks save).
- Live duplicate check (300 ms debounce, ignores the variant itself): "Already used by <product> — open".
- Alternates for saved variants: add (typing/scan), remove (confirm), **Make main** (swaps main and alternate; needs
  the PR-A endpoint, hidden until available, otherwise remove-then-add guidance is not offered — avoids a window with
  no code).
- **Generate:** saved variant → server endpoint; new/unsaved → local `generateStoreCode`, with one automatic regeneration
  if the save reports a conflict. Never overwrites an existing code (button hidden when a code exists).
- Preview is `BarcodeSvg`; **Print label** opens `/labels` with this variant queued (saved variants only).

### 10. Contract-change request to PR-A (`docs/handoffs/pr-b-barcode-request.md`)

1. Export `generateStoreCode()` (+ `classifyStoreCode`, `luhn32`) from `@storefront/domain`; use it in
   `POST /variants/:id/barcode/generate`. Keep `generateInternalEan13` for already-issued legacy codes only.
2. `GET /catalog/scan-lookup?code=&storeId=` returning `{kind:'variant'|'serial'|'weighted'|'none', variant, …}` with the
   order serial → exact → scale, atomically. Web uses the three existing calls (reordered) until it exists.
3. Reject linking a code that is a valid EAN-13 starting `2` whose PLU belongs to an active weighted variant
   (`422 RESERVED_CODE`), and reject setting a weighted PLU that would shadow an existing exact code.
4. Write an audit entry (`variant.barcode.updated`, with old and new value) when `PATCH /variants/:id` changes
   `barcode`; today only generate/alias changes are audited. Add an optional `source` (`scan_camera|scan_wedge|manual`).
5. `POST /variants/:id/barcode/make-main { barcode }`: atomic swap of main and an alternate, audited.

## Algorithm correctness checklist (what tests must prove)

- `normalise`: strips controls and AIM prefix, rejects >80 or non-ASCII, never alters digits.
- `resolveScan`: exact beats scale (a generated `20…` code equal to a PLU pattern resolves to its own variant);
  ambiguous never guesses; offline miss never fabricates; serial lookup still wins for serialised units.
- `generateStoreCode`: always matches the format, passes its check character, unbiased sampling (distribution test),
  never valid EAN-13/UPC-A, never begins with `2`; 10,000 samples have no collision after the retry policy.
- `linkCode`: first code becomes main, later codes become alternates; replays are idempotent; conflict, limit, offline
  and permission paths show the right message; the original scan is replayed once.
- Scan service: handler stack ordering, modal suspension, wedge gap heuristics, 1500 ms camera de-duplication,
  two-consecutive-read confirmation, tracks stopped on close/route change/hide.

## Testing

- **Unit (vitest):** classify, normalise, resolve (table-driven), store code, link, handler stack, camera loop with a
  fake engine and fake timers.
- **Component:** `ScanInput`, `LinkSheet` (permission, offline, conflict), product form barcode section, Labels page
  queue and preview, cashier toast vs manager toast.
- **Playwright:** wedge scan on `/products` opens the product; unknown scan on `/products` → link → rescan; at the
  register an unknown scan shows the toast, a manager links it, the item is added; camera flow using Chromium's
  fake video device with a barcode image, run with both a stubbed native `BarcodeDetector` and the ZXing fallback;
  `/labels` print queue, Link mode, the Products → Labels handoff; axe checks on the new screens.
- **Demo mode:** the demo service mirrors the new behaviour and the DEMO banner is visible on all new screens.

## Risks and open items

- iOS/iPadOS camera in an installed PWA needs 16.4+; verify on a device. Camera performance on low-end Android
  is the main reason for ROI cropping and 2-read confirmation.
- ZXing wasm adds a one-time download (lazy); if precaching it bloats the service worker, switch to the JS build.
- Scanner keyboard-layout mismatches (non-US layouts mangle punctuation) can corrupt `SF` codes or alternates;
  letters/digits are safe, and the Luhn check character catches most corruption of store codes.
- Server hardening (items 3-5 above) is not in this PR; until then web guards are advisory and the server-side
  uniqueness trigger remains the only hard guarantee.
- Label width for 11-character Code 128 on 38 mm labels does not fit; a compact numeric store code is a possible
  later option.

## Left to the builder

File layout inside the folders named above, component styling (Warm Minimal tokens, true dark mode), exact copy,
`ScanInput` API details, how the top-bar scan button is shown on desktop, and the wasm vs JS ZXing choice.
