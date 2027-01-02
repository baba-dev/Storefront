# Shop experience: animated hero, featured products and filters (design)

Status: approach and design approved by the owner in conversation on 2026-12-28 ("Use the shopfront hero").

## Intent and why
The live shop (`/shop`) is plain: a static banner, letter tiles, and one grid of identical placeholder icons. The owner asked for a slick WebGL animated hero, filters, featured products "and more". Our reading, not yet corrected by the owner: impress shoppers on first load and give the owner something strong to show clients, since each client gets a separate deployment.

## What exists today
- The 22 live products have no photos and no descriptions. The design must look good without them and improve when they arrive.
- Shoppers can search, pick one category and sort. The price filter in the 2026-12-26 shop design is not present.
- "Featured" is only a sort label over the hand-typed `shopSort` number. The hero headline is always the business name.

## Goals
1. **Hero.** The existing shopfront illustration gains depth (tilts with pointer or scroll), glowing windows, drifting light particles, and an evening look in dark mode. Text and buttons render first; the 3D loads after. The merchant edits headline and tagline in Settings.
2. **Home page order.** Hero, category tiles with artwork, featured row, best sellers, new arrivals, good-to-know facts.
3. **Featured.** A "Feature in shop" switch per product. No featured products means no row.
4. **Best sellers.** Ranked from real sales. No invented popularity.
5. **Filters.** Price range, category, in stock only, featured; product counts; removable tags; shareable URLs. Sidebar on desktop, slide-up panel on phones.
6. **Cards.** Quick view, hover lift, add-to-cart feedback, category artwork when there is no photo.
7. The demo shop (`/shop/demo`) gets the same experience without calling the API.

## Non-goals
Sale prices, reviews, wishlists, accounts, per-client hero artwork upload, new product photography, and any change to cart pricing, checkout, orders or payment.

## Anti-goals
- Invented reviews, discounts, scarcity or countdowns.
- A hero that delays the text, drains a phone, or cannot be stopped.
- Exposing sales figures, stock counts, cost or hidden products.
- Artwork that a shopper could mistake for a photo of the actual product.

## Approaches
| Approach | Trade-off |
|---|---|
| **Shopfront with depth, small hand-written WebGL (chosen)** | Works today for any client; tiny download; no true 3D model, so the tilt stays subtle |
| Floating 3D cards of product photos | Sells products harder; looks empty while no product has a photo |
| Full 3D model with a 3D library | Free camera movement; needs a modelled asset and a much larger download |

The owner chose the shopfront over product photos. Hand-written WebGL over a library is the builder's call.

## Behaviour
- **Still image first.** Reduced motion, data saver, weak devices, missing WebGL or a lost graphics context all leave the still illustration. Nothing looks broken.
- **Pause control.** The hero moves for longer than five seconds, so it has a visible pause/play button. It also stops when off screen or in a background tab.
- **Best sellers** are units sold in the last 90 days across register and online, less refunds. The row needs at least three products. Only the order is public, never the numbers.
- **Price filter** works on the price printed on the card (the cheapest variant).
- **In stock** means at least one variant that can be bought online now.
- **Counts** beside a filter say how many products a shopper would see by choosing it with the other filters unchanged.
- **Category artwork** uses the existing illustrations where a category name clearly matches, a line icon where one fits, otherwise the first letter. On a product card it carries the category name as a caption, so it reads as a category picture and not a product photo.
- **Headline.** Blank keeps "Welcome to" plus the business name.

## Constraints
- One branch and one PR for migration, API, contracts and web UI (owner's standing instruction). Migrations are append-only and additive.
- Public endpoints stay read-only and bound to the deployment's one shop.
- Warm Minimal look on existing tokens, true dark mode, WCAG AA, 44 px touch targets.

## Left to the builder
Shader details, particle counts, exact spacing and easing.

## Builder's calls (change any)
90-day window; three-product minimum for best sellers; headline limit 80 and tagline limit 160 characters; the default sort is relabelled "Recommended" so it is not confused with the featured filter; contact details leave the hero and stay in the footer.
