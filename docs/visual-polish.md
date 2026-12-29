# Retail Atelier — Storefront visual polish

A warmer continuation of the existing green design system: ivory canvas, forest accents, clear operational controls, restrained depth and tactile retail imagery. Changes cover authentication, merchant overview, register, product list and the shared navigation, panels, tables, empty states and dialogs. Responsive layouts and true dark theme are retained. The visual layer is screen-only; receipt print rules remain separate.

## Artwork

Generated with the built-in image generation tool, then converted to WebP using ImageMagick. No external image host or font dependency. Repository assets:

- `apps/web/public/artwork/boutique-v1.webp` (900 × 1350): boutique illustration for authentication and overview.
- `apps/web/public/artwork/catalog-v1.webp` (1536 × 1024): twelve demo product packshots, addressed as a 4 × 3 CSS sprite. Approximately 180 KB total for both images.

Prompts: a tactile miniature boutique with forest-green/ivory awning, cream stone, arched entrance, amber lighting, kraft parcels and planter on a deep forest background, no text/logos/people; and a regular twelve-cell studio catalog of earbuds, speaker, cable, phone case, tote, bottle, mug, candle, lamp, notebook, charger and gift wrapping, with ivory backgrounds and sage/forest/sand materials, no text or logos.

The sample catalog is illustrative, including variant colours. Exact known sample variant IDs AND demo mode are required for sprite images. Live products use their supplied image URL or a neutral package/initials fallback; failed URLs fall back gracefully. Image URLs survive catalog-cache reads; authenticated `/api/` media remains network-only under the existing service-worker policy. No merchant image CRUD or backend API contract changes are introduced.

## Review

Use `/signin`, demo `/pos`, `/`, `/products`, and appearance settings to review both themes. Existing responsive/axe tests cover five widths and both themes, checkout, keyboard controls, offline recovery and PWA behavior. New tests cover sample-image isolation, failed photo recovery, entry-page responsive layout and loading of artwork.

No database migrations, payment logic, checkout totals, authorization or production deployment changes.

The storefront symbol is also carried through favicon, app icons and maskable PWA icon; the shell cache version advances so installed clients can pick up the refreshed identity using the existing user-controlled update flow.

Validation completed: `pnpm typecheck`, `pnpm test` (77 tests), production Vite build, and `PW_CHROMIUM_PATH=/tmp/chromium SCREENSHOTS=1 pnpm --filter @storefront/web e2e --workers=2` (48 tests). The local browser binary came from the temporary `@sparticuz/chromium` package because this environment's system Chromium was absent; no browser dependency was added to the repository. Screenshot captures include sign-in at 390/768/1366 px and register/merchant screens in both themes. Screenshots are review evidence, not pixel-diff assertions. Real Worker/API integration remains covered by the repository's separate CI gate.

## Guided onboarding

New live-mode **owners** are sent from `/` into a short, full-screen setup instead of the bare dashboard. Design: [`docs/superpowers/specs/2026-12-23-guided-onboarding-design.md`](superpowers/specs/2026-12-23-guided-onboarding-design.md).

| Step | Collects | "Change this later" |
|---|---|---|
| 1 Business | business name, store name (currency shown, locked) | Settings → Business, Stores & registers |
| 2 Tax | default rate, prices include tax, cash rounding, tax ID, fiscal year | Settings → Tax & rounding, Business |
| 3 Products | one product, a spreadsheet import, or skip | Products |
| 4 Register | register name, opening cash (opens the first shift) | Settings → Stores & registers |
| 5 Ready | "Ring your first sale"; optional receipts step (address, contact, logo, header/footer) | Settings → Receipts, Stores & registers |

Every save goes through the real API; a failed save keeps the owner on the step with their input. The resume point comes from server state (products exist, a shift is open), so a refresh never restarts or duplicates anything. Skipped items return as a dismissible **Getting started** checklist on the dashboard (products, receipts, team, printer; team and printer stay until dismissed because the app can't cheaply tell if they're set up).

**Who is redirected:** live-mode owners with no finished/skipped flag on this device **and** no products or orders. Demo mode, managers/cashiers and existing merchants never are.

**Reset it** (device-scoped flags, per organization) from the browser console:

```js
localStorage.removeItem('storefront-onboarding:<orgId>');              // see the wizard again (if the business is still empty)
localStorage.removeItem('storefront-getting-started-dismissed:<orgId>'); // bring the dashboard checklist back
```

Known limits: the finished/skipped flag lives on the device, so an owner on a new device with an empty business sees setup again; logo upload needs media storage and shows a calm note where it isn't configured (staging). Screenshots: `docs/screenshots/onboarding-*.png` (light, dark, phone), regenerated with `SCREENSHOTS=1 pnpm --filter @storefront/web exec playwright test e2e/onboarding.spec.ts`.

## Animated shop hero

`/shop` opens with the shopfront illustration given depth, lamp light, a swaying awning and drifting motes by a small WebGL2 scene (`apps/web/src/shop/hero/`), loaded after the page has settled. The still picture stays in place for shoppers who ask for less motion or use data saver, on devices with 2 GB of memory or 2 processor cores, without hardware rendering, and whenever the scene fails or loses its graphics context. A pause button is always offered while it moves, and it stops off screen and in background tabs.

- `shopfront-map-v1.webp` holds the depth (red), lamp (green) and awning (blue) data; `shopfront-v1-800.webp` is the phone size. Run `node apps/web/scripts/build-hero-map.mjs` to rebuild both if the illustration changes; the shapes in that script are traced by hand and must be retraced.
- Browser tests have no graphics card, so they set `window.__shopHeroAllowSoftware` before loading the page.
- Category pictures come from `categories-v1.webp`, chosen by name in `apps/web/src/shop/category-art.ts`. A product without a photo shows its category's picture with the category name on it, so it does not pass for a photo of the product.
