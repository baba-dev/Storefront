# Shop Experience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give `/shop` an animated shopfront hero, featured products, best sellers, real filters and livelier cards.

**Architecture:** One additive migration adds a featured flag and hero text. The public catalogue query gains filters, and two read-only endpoints supply filter counts and best sellers. The hero is a lazily imported WebGL2 module drawn over the existing still image, so every failure leaves the still visible.

**Tech Stack:** Cloudflare Workers, Hono, D1, Zod, React 19, React Router 7, TanStack Query, plain CSS, WebGL2, Vitest, node:test, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-28-shop-experience-design.md`

## Global Constraints

- Work on `claude/dazzling-sagan-efvst1`. API, migration, contracts and UI ship in one PR.
- Never edit migrations 0001-0053. The only new migration is `0054_shop_experience.sql`, additive.
- No new runtime dependencies. No WebGL library.
- Hero chunk at most 12 kB gzip; `shopfront-map-v1.webp` at most 40 kB. The shop entry must not statically import the hero chunk.
- Money is integer minor units. Public responses never contain units sold, stock counts, cost or hidden products.
- Motion runs only under `prefers-reduced-motion: no-preference`. Touch targets at least 44 px. Light and dark both pass axe.
- Checkout, cart pricing and order code stay unchanged.
- Demo pages make no `/api/` calls and keep the demo banner.
- Hidden pages and rows never leave an empty heading.

## Review Focus

1. A shared link with bad filters (`minPrice=abc`, `minPrice=900&maxPrice=100`, unknown category): the page works, ignoring bad values and swapping a reversed range. (Tasks 2, 6)
2. A shopper changes filters quickly: an old response never replaces the newer result, and "Load more" restarts from page one. (Task 6)
3. The graphics context is lost, or the hero unmounts while its code is loading: the still image stays and no animation loop survives. (Task 5)
4. A long headline, or a business name with no spaces, at 320 px: it wraps, with no sideways scroll and no text under the artwork. (Task 5)
5. A best seller is later hidden or archived: it disappears from the row, even when cached. (Task 3)

## File map

| File | Responsibility |
|---|---|
| `apps/api/migrations/0054_shop_experience.sql` | New columns |
| `packages/contracts/src/shop.ts` | Public and settings schemas |
| `apps/api/src/shop-public.ts` | Filters, featured, endpoints |
| `apps/api/src/shop-filters.ts` | Parse query, build the shared WHERE clause |
| `apps/api/src/shop-best-sellers.ts` | Ranking query and its cache |
| `apps/web/scripts/build-hero-map.mjs` | Generates the hero depth/glow map |
| `apps/web/src/shop/hero/` | `hero-mode.ts`, `hero-scene.ts`, `ShopHero.tsx` |
| `apps/web/src/shop/category-art.ts`, `components/CategoryArt.tsx` | Category name to artwork |
| `apps/web/src/shop/filters.ts`, `components/FilterPanel.tsx`, `components/FilterTags.tsx` | URL filter state and UI |
| `apps/web/src/shop/components/ProductRow.tsx`, `QuickView.tsx`, `VariantPicker.tsx` | Swipe row, quick view, shared picker |

---

### Task 1: Featured flag and hero text, database to admin UI

**Files:**
- Create: `apps/api/migrations/0054_shop_experience.sql`, `tests/shop-experience.test.mjs`
- Modify: `packages/contracts/src/shop.ts`, `apps/api/src/{catalog,shop-admin,shop-public}.ts`, `apps/web/src/api/{types,compat,live}.ts`, `apps/web/src/features/merchant/Products.tsx`, `apps/web/src/features/shop/ShopSettingsSection.tsx`, `.github/workflows/ci.yml`
- Test: also `packages/contracts/src/shop.test.ts`, `apps/web/src/features/shop/ShopSettingsSection.test.tsx`

**Interfaces:**
- Produces: `ShopProduct.featured: boolean`; `ShopConfig.heroTitle: string`, `ShopConfig.heroTagline: string`; the same two fields on `ShopSettingsInput`; `Product.shopFeatured?: boolean` in the merchant client.

- [ ] **Step 1: Write failing tests** in `tests/shop-experience.test.mjs`, using `shop()` from `tests/fixtures/shop-app.mjs`:

```js
test('featured and hero text default to off and blank, and are public once set',async()=>{
 const s=shop();
 assert.equal((await s.get('/shop/products')).data[0].featured,false);
 assert.equal((await s.get('/shop/config')).data.heroTitle,'');
 s.sql.exec("UPDATE products SET shop_featured=1; UPDATE shop_settings SET hero_title='Play more',hero_tagline='Toys that last'");
 assert.equal((await s.get('/shop/products')).data[0].featured,true);
 const {heroTitle,heroTagline}=(await s.get('/shop/config')).data;
 assert.deepEqual([heroTitle,heroTagline],['Play more','Toys that last']);
});
```

  Contract tests: an 80-character `heroTitle` passes and 81 fails; a 160-character `heroTagline` passes and 161 fails; settings input without either parses to `''`.
  Settings UI test: typing "Play more" into "Headline" sends `heroTitle: 'Play more'` in the save body.
- [ ] **Step 2: Run** `node --test tests/shop-experience.test.mjs`. Expected: FAIL, no column `shop_featured`.
- [ ] **Step 3: Write the migration**

```sql
-- Shop experience: merchant-picked featured products and editable hero text. Additive only.
ALTER TABLE products ADD COLUMN shop_featured INTEGER NOT NULL DEFAULT 0 CHECK(shop_featured IN (0,1));
ALTER TABLE shop_settings ADD COLUMN hero_title TEXT NOT NULL DEFAULT '';
ALTER TABLE shop_settings ADD COLUMN hero_tagline TEXT NOT NULL DEFAULT '';
```

- [ ] **Step 4: Extend contracts.** Inputs use the existing `plain(80)` and `plain(160)` helpers with `.default('')`; public config uses `z.string().default('')`; product uses `z.boolean().default(false)`.
- [ ] **Step 5: Thread the fields through the API.** `shopFeatured` follows `shopVisible` everywhere in `catalog.ts` (list, get, create, patch), including the boolean conversion in `shopFields`; create defaults to `false`. Hero fields follow `contactText` in both settings routes and `resolveShop`.
- [ ] **Step 6: Admin UI.** Products: `Switch` labelled "Feature in shop" under "Show in shop", disabled when the product is hidden from the shop, hint "Shown in the Featured row on your shop's home page." Settings: a "Shop front page" panel with "Headline" (hint: "Leave empty to welcome shoppers with your business name.") and "Tagline", both with character counts.
- [ ] **Step 7: Add the test file** to the "Online shop in-process tests" command in `ci.yml`.
- [ ] **Step 8: Run** `node --test tests/shop-experience.test.mjs && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 9: Commit** `Add featured products and editable shop headline`.

### Task 2: Catalogue filters and counts

**Files:**
- Create: `apps/api/src/shop-filters.ts`
- Modify: `apps/api/src/shop-public.ts`, `packages/contracts/src/shop.ts`, `tests/route-policy.mjs`
- Test: `tests/shop-experience.test.mjs`

**Interfaces:**
- Consumes: `products.shop_featured`.
- Produces:
  - `type ShopFilters = {q:string;category:string;minPrice:number|null;maxPrice:number|null;inStock:boolean;featured:boolean}`
  - `parseShopFilters(query:(name:string)=>string|undefined):ShopFilters`
  - `filterSql(f:ShopFilters,shop:{organizationId:string;storeId:string},omit?:'category'|'price'|'inStock'|'featured'):{where:string;args:(string|number)[]}`
  - `GET /shop/products` accepts `minPrice`, `maxPrice` (minor units), `inStock=1`, `featured=1`
  - `GET /shop/facets` takes the same filters and returns `ShopFacets = {total:number;priceMinMinor:number;priceMaxMinor:number;inStock:number;featured:number;categories:{id:string;count:number}[]}`

- [ ] **Step 1: Write failing tests.** Seed: A 1000 in stock, category X, featured; B 2000 out of stock, category X; C 3000 in stock, category Y; D 4000 in stock but serial-tracked, category Y; plus one hidden product. Remove the fixture's own product first. Assertions:
  - `minPrice=2000&maxPrice=3000` gives B, C; both ends inclusive.
  - `inStock=1` gives A, C. D is excluded because it cannot be bought online.
  - `featured=1` gives A.
  - `minPrice=abc`, `minPrice=-5` and `maxPrice=1e999` are each ignored: A, B, C, D.
  - `minPrice=3000&maxPrice=2000` is swapped: B, C.
  - A product with variants at 1000 and 5000 is matched on 1000 only.
  - Facets with no filters: `total` 4, range 1000-4000, `inStock` 2, `featured` 1, X 2, Y 2.
  - Facets with `category=X&inStock=1`: `total` 1, X 1, Y 1, `inStock` 1.
  - Facets with nothing matching: `total` 0 and both prices 0, not null.
  - Walking `inStock=1&limit=1` by cursor gives A then C with no repeats.
- [ ] **Step 2: Run** the file. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Every value is bound, never interpolated. Price compares against the existing cheapest-variant subquery. The in-stock condition is the SQL form of `sellableVariant` plus `track_stock=0 OR` balance at the shop's store above zero; put a comment on each pointing to the other. Each count omits only its own filter; price bounds omit price; `total` omits nothing.
- [ ] **Step 4: Register** `GET /shop/facets` in the public list of `tests/route-policy.mjs`, with the same `Cache-Control` as products.
- [ ] **Step 5: Run** `node --test tests/shop-experience.test.mjs tests/shop-catalogue.test.mjs && node tests/verify-route-policy.mjs`. Expected: PASS.
- [ ] **Step 6: Commit** `Add shop price, stock and featured filters with counts`.

### Task 3: Best sellers from real sales

**Files:**
- Create: `apps/api/src/shop-best-sellers.ts`
- Modify: `apps/api/src/shop-public.ts`, `tests/route-policy.mjs`
- Test: `tests/shop-experience.test.mjs`

**Interfaces:**
- Produces: `bestSellerIds(c:ApiContext,organizationId:string):Promise<string[]>` (at most 24, best first); `GET /shop/best-sellers` returning at most 8 `ShopProduct`, in rank order.

- [ ] **Step 1: Write failing tests:**
  - 5 units of A and 9 of B gives B, A.
  - Refunding 6 of B gives A, B.
  - A fully refunded product is absent.
  - Sales 91 days old and orders outside `('completed','partially_returned','returned')` do not count.
  - Weighed variants (`measurement_mode` other than `unit`) do not count.
  - No sales gives `[]`.
  - Hiding B after a first request removes it from the second.
  - Response JSON contains neither `units` nor `quantity`.
- [ ] **Step 2: Run.** Expected: FAIL with 404.
- [ ] **Step 3: Implement.** Sum `order_items.quantity` less `refund_items.quantity` per product over 90 days, keep totals above zero, tie-break by product id. Cache **only the id list** for 10 minutes in `caches.default` when that global exists, keyed by organization id. Load products fresh through `loadProducts` (new `ids` option using `json_each`), so visibility and price are always current. The cache matters because this scan would otherwise run on every home page view.
- [ ] **Step 4: Register** the route as public and run the file plus `verify-route-policy.mjs`. Expected: PASS.
- [ ] **Step 5: Commit** `Add shop best sellers from real sales`.

### Task 4: Shop client, demo adapter and category artwork

**Files:**
- Create: `apps/web/src/shop/category-art.ts`, `category-art.test.ts`, `components/CategoryArt.tsx`
- Modify: `apps/web/src/shop/{shop-api,demo-adapter,demo-catalogue,shop-context}.ts(x)`, `components/ProductCard.tsx`, `pages/{HomePage,ProductPage}.tsx`, `shop.css`
- Test: `shop-api.test.ts`, `demo-adapter.test.ts`, `components/ProductCard.test.tsx`

**Interfaces:**
- Produces:
  - `type ProductFilters = {q?:string;category?:string;minPrice?:number;maxPrice?:number;inStock?:boolean;featured?:boolean}`; `ProductQuery` extends it
  - `ShopApi.facets(filters?:ProductFilters,signal?:AbortSignal):Promise<ShopFacets>` and `ShopApi.bestSellers(signal?:AbortSignal):Promise<ShopProduct[]>`
  - `categoryArt(name:string):{kind:'sprite';index:number}|{kind:'icon';icon:'palette'|'baby'|'car'|'tree'}|{kind:'letter';letter:string}`
  - `<CategoryArt name={string} caption?={boolean} />`
  - `useCategoryName(id:string|null):string|null`, sharing query key `['shop','categories']`

- [ ] **Step 1: Write failing tests** for `categoryArt`:

| Name | Result |
|---|---|
| Building & Blocks | sprite 0 |
| Soft Toys | sprite 1 |
| Puzzles & Games | sprite 2 |
| Footwear | sprite 11 |
| Phone accessories | sprite 23 |
| Art & Craft | icon palette |
| Baby & Toddler | icon baby |
| Vehicles | icon car |
| Wooden Toys | icon tree |
| Party snacks | sprite 8, not party |
| Smartwatches | letter S, not art |
| Émile | letter É |
| (blank) | letter `?` |

  Client tests: `facets({minPrice:1000,inStock:true})` requests `/api/v1/shop/facets?minPrice=1000&inStock=1`. Demo tests: the same filter rules as Task 2, and no `fetch` call. Card test: with no photo it shows the category name as a caption; with a photo it shows none.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- src/shop`. Expected: FAIL.
- [ ] **Step 3: Implement.** Ordered, whole-word, case-insensitive rules, most specific first. Sprites come from `/artwork/categories-v1.webp` (5 × 5, row by row). Mark three demo products as featured and return four fixed demo best sellers.
- [ ] **Step 4: Use `CategoryArt`** for home tiles, and for the no-photo state on cards and the product page.
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit** `Add category artwork and shop client filters`.

### Task 5: Animated shopfront hero

**Files:**
- Create: `apps/web/scripts/build-hero-map.mjs`, `apps/web/public/artwork/shopfront-map-v1.webp`, `apps/web/src/shop/hero/{hero-mode.ts,hero-mode.test.ts,hero-scene.ts,ShopHero.tsx,ShopHero.test.tsx}`, `apps/web/e2e/shop-experience.spec.ts`
- Modify: `apps/web/src/shop/pages/HomePage.tsx`, `apps/web/src/shop/shop.css`

**Interfaces:**
- Consumes: `ShopConfig.heroTitle`, `ShopConfig.heroTagline`.
- Produces:
  - `heroMode(env:{reducedMotion:boolean;saveData:boolean;deviceMemory?:number;cores?:number}):'still'|'webgl'`
  - `createHeroScene(canvas:HTMLCanvasElement,opts:{dark:boolean;compact:boolean;onLost:()=>void}):Promise<HeroScene|null>`
  - `HeroScene = {setPointer(x:number,y:number):void;setScroll(progress:number):void;setDark(dark:boolean):void;setRunning(running:boolean):void;destroy():void}`
  - `<ShopHero />`, whose root has `data-hero="still"|"webgl"`

- [ ] **Step 1: Generate the map.** The script draws polygons on a 600 × 400 canvas in the installed Chromium and saves WebP. Red is depth (back wall 0.35, awning 0.75, plants, bicycle and parcels 0.9, pavement front 1.0, edges blurred 6 px). Green is window and lamp glow. Blue is awning sway, strongest at the scalloped edge. Trace from `shopfront-v1.webp`. Check by eye at 3× tilt that no object tears.
- [ ] **Step 2: Write failing unit tests:**
  - `heroMode` is `still` for reduced motion, data saver, `deviceMemory` 2 or `cores` 2; `webgl` for 8 and 8, and when both are unknown.
  - Blank headline renders "Welcome to" and the business name as the `h1`; a set headline becomes the `h1` with the business name above it; a blank tagline renders no paragraph.
  - With `createHeroScene` mocked: `null` leaves `data-hero="still"`; `onLost` returns it to `still` and removes the pause button; unmounting before it resolves calls `destroy()` once.
  - "Pause animation" calls `setRunning(false)` and becomes "Play animation".
- [ ] **Step 3: Run** `pnpm --filter @storefront/web test -- src/shop/hero`. Expected: FAIL.
- [ ] **Step 4: Implement the scene.** One WebGL2 context, two programs:
  - Picture: offset texture lookup by `(depth - 0.5) * tilt`, at most 2.5% of width; add warm light by the glow channel with a slow flicker; sway the awning by the blue channel. Evening mode darkens and cools the picture while strengthening the glow, easing over 600 ms.
  - Particles: 36 soft points, or 16 when compact.
  - Pixel ratio capped at 1.5, or 1 when compact. Request the context with `failIfMajorPerformanceCaveat: true` unless `window.__shopHeroAllowSoftware` is set, which only tests do.
  - Pointer input eases; without a pointer, scroll plus a slow idle drift moves the tilt.
- [ ] **Step 5: Implement `ShopHero`.** Render text, buttons and the still at once. Import the scene after first paint and idle. Fade the canvas in after its first frame, then hide the still. Stop when off screen (`IntersectionObserver`) or `document.hidden`. Follow the shop theme. Buttons: "Shop all products", plus "See featured" only when featured products exist. Below 800 px the artwork sits under the text; today it is missing on phones.
- [ ] **Step 6: Write Playwright tests** on `/shop/demo`: with the software flag, `data-hero` becomes `webgl`, and pausing leaves two screenshots 500 ms apart identical; with reduced motion it stays `still` and the hero chunk is never requested; a `WEBGL_lose_context` call returns to `still`; at 320 px, using a mocked live config with an 80-character unbroken headline, `scrollWidth` equals `clientWidth` and the text and artwork boxes do not overlap.
- [ ] **Step 7: Run** unit tests, then `pnpm --filter @storefront/web e2e e2e/shop-experience.spec.ts --trace off`. Expected: PASS. Confirm both size limits from the build output and file size.
- [ ] **Step 8: Commit** `Add animated shopfront hero`.

### Task 6: Filters on the product page

**Files:**
- Create: `apps/web/src/shop/{filters.ts,filters.test.ts}`, `components/{FilterPanel,FilterTags}.tsx`
- Modify: `apps/web/src/shop/pages/ProductsPage.tsx`, `shop.css`
- Test: `apps/web/src/shop/pages/browse.test.tsx`, `apps/web/e2e/shop-experience.spec.ts`

**Interfaces:**
- Consumes: `ProductFilters`, `ShopApi.facets`.
- Produces: `readFilters(params:URLSearchParams):ProductFilters`; `writeFilters(params:URLSearchParams,next:ProductFilters):URLSearchParams` (keeps `sort`). Prices in the URL are minor units.

- [ ] **Step 1: Write failing tests:**
  - `readFilters` drops `minPrice=abc` and negatives, and swaps a reversed range.
  - Read then write round-trips all six filters and keeps `sort=new`.
  - Ticking "In stock only" adds `inStock=1` and requests products without a cursor.
  - Two quick filter changes where the first response arrives last show the second result.
  - A category with count 0 is disabled unless it is the selected one.
  - Removing the "Under ₹500" tag clears only the price; "Clear all" keeps the search and sort.
  - An unknown category shows the empty state with "Clear filters".
  - If facets fail, products still show and filters work without counts.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- src/shop`. Expected: FAIL.
- [ ] **Step 3: Implement.** Native inputs: category radios, two price fields in major units applied on blur or Enter, two checkboxes. Desktop (1000 px and up): sticky 240 px sidebar with a three-column grid. Below that: a "Filters" button with the active count opens the shared `Dialog`, styled to rise from the bottom, with "Show N products" closing it. The filter panel replaces the category chips. Announce the new total politely. Relabel the default sort "Recommended".
- [ ] **Step 4: Add Playwright tests:** phone and desktop filtering, reloading a filtered URL, keyboard-only use, and axe in both themes.
- [ ] **Step 5: Run** unit and e2e. Expected: PASS.
- [ ] **Step 6: Commit** `Add shop filters`.

### Task 7: Home rows, quick view and card motion

**Files:**
- Create: `apps/web/src/shop/components/{ProductRow,QuickView,VariantPicker}.tsx`, `ProductRow.test.tsx`, `QuickView.test.tsx`
- Modify: `apps/web/src/shop/pages/{HomePage,ProductPage}.tsx`, `components/{ProductCard,AddToCart}.tsx`, `ShopLayout.tsx`, `shop.css`

**Interfaces:**
- Consumes: `ShopApi.products({featured:true,limit:12})`, `ShopApi.bestSellers()`.
- Produces: `<ProductRow title products seeAllHref? />`; `<QuickView product onClose />`; `<VariantPicker product value onChange />`, extracted from `ProductPage` with no behaviour change.

- [ ] **Step 1: Write failing tests:**
  - No featured products means no "Featured" heading; two best sellers means no "Best sellers" heading, three means there is one.
  - A failed featured or best-seller request hides that row and leaves the rest of the page.
  - "Quick view of Bunny Plush" opens a dialog with that title; choosing a variant and adding puts that variant in the cart; closing returns focus to the button.
  - An out-of-stock product in quick view cannot be added.
  - Sections appear in the order set by the spec.
- [ ] **Step 2: Run** `pnpm --filter @storefront/web test -- src/shop`. Expected: FAIL.
- [ ] **Step 3: Implement.** `ProductRow` is a focusable scroll-snap list with previous and next buttons that disable at each end. Quick view is always visible on touch devices and appears on hover or focus elsewhere. After a successful add, the button shows a tick and "Added" for 1.5 s and the cart badge bumps; the existing live-region message stays the only announcement. Cards lift and their images zoom slightly. Sections reveal on scroll with CSS `animation-timeline: view()` inside `@supports`, so unsupported browsers show content immediately.
- [ ] **Step 4: Run** `pnpm --filter @storefront/web test`. Expected: PASS, including the unchanged `ProductPage` tests.
- [ ] **Step 5: Commit** `Add featured and best seller rows, quick view and card motion`.

### Task 8: Full verification, docs and evidence

**Files:**
- Create: `apps/web/e2e-worker/shop-experience.spec.ts`
- Modify: `apps/web/e2e/{demo-shop,screenshots}.spec.ts`, `docs/{api-contract,deployment,visual-polish}.md`

- [ ] **Step 1: Write the Worker test.** A merchant sets a headline and features a product; a signed-out shopper sees both, filters by price and stock, opens quick view, and places a pickup order. Turn the shop off in `finally`, as the other shop specs do.
- [ ] **Step 2: Extend the demo test** to visit the filters and quick view and still make no `/api/` calls.
- [ ] **Step 3: Update docs.** API contract: new parameters, two endpoints, new fields. Deployment: apply `0054_shop_experience.sql` through the protected migration workflow **before** deploying the Worker.
- [ ] **Step 4: Run the gate:** `pnpm typecheck && pnpm test && pnpm build && pnpm db:local`, the CI shop node tests, `verify-route-policy.mjs`, both Playwright suites with `--trace off`, and the CPU budget check. Expected: all PASS.
- [ ] **Step 5: Measure** `/shop` on a mobile profile before and after: Lighthouse performance, LCP and CLS. Target performance at least 90 and CLS below 0.05. Report the real numbers in the PR.
- [ ] **Step 6: Capture** home, filtered list and quick view at 390 and 1440 px in both themes, and review them by eye.
- [ ] **Step 7: Commit** `Verify and document the shop experience`, push, and update the PR with results, the migration and remaining risks.
