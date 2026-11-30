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
