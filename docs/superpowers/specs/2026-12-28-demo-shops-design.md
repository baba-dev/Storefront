# Demo shops for every demo outlet

Status: proposed, awaiting owner approval. Extends [the online shop design](2026-12-26-online-shop-design.md).

## Intent

A prospective client who tries one of the five demo outlets (toys, grocers, mall, pharmacy, electronics) should be able to see the whole online-shop loop with that outlet's own products: place an order as a shopper, then open the same outlet's merchant demo and watch it arrive in **Online orders**, confirm payment, cancel it, and see the resulting sale in Orders. Today only a single toys sample exists at `/shop/demo`, and the merchant demo has no Online orders screen.

## Goals

1. One demo shop per outlet at `/shop/demo/<slug>` (`toys`, `grocers`, `mall`, `pharmacy`, `electronics`), each with that outlet's categories and products.
2. Orders placed in a demo shop appear in that outlet's merchant demo under **Online orders**, with the real screens (queue, detail, confirm payment, cancel, status changes).
3. Confirming a demo order creates a demo sale in that outlet's in-memory merchant demo, so Orders and reports show it. Cancelling releases the reservation.
4. Every demo screen stays unmistakably demo. Nothing ever calls the live API.

## Non-goals and anti-goals

- No real shop rows, organizations or endpoints for the seeded demo outlets in D1. The live deployment still has exactly one shop, bound to one organization. Anything that lets a demo visitor reach a real shop endpoint is a failure.
- No new public API endpoints, no migrations.
- No real payment instructions: `upiUri` stays null in every demo.
- No emails from the demo.

## Approaches considered

- **A. Static per-outlet shop in the browser only.** Cheap and safe, but a demo shopper never sees the merchant side.
- **B. A plus the merchant side (chosen by the owner, with A for all five outlets).** Shop demo and merchant demo share a small browser-side store; the merchant demo's in-memory service gains the shop-admin methods.
- **C. Real shops on the seeded demo organizations.** Rejected: contradicts one shop per deployment and the organization binding, and would put public endpoints on demo data.

## Design

**Routes and mode.** `selectShopMode` keeps selecting demo only by the URL prefix `/shop/demo`. The next path segment is the outlet slug. `/shop/demo` alone redirects to `/shop/demo/toys` so existing links keep working. An unknown slug shows the demo "not found" page (with the demo banner). The router basename becomes `/shop/demo/<slug>`.

**Per-outlet catalogues.** One static module per outlet in `apps/web/src/shop/demo-catalogues/`, loaded lazily by slug (like the profiles are), so the shop entry never grows by more than the outlet being viewed. Each has about 12 fictional products across the outlet's categories, with prices matching that outlet's register demo by value. A unit test compares every shop product's name and price against the profile's seed so the two cannot drift. Outlets whose register demo uses weighed, batch-tracked or serial-tracked items (grocers, pharmacy, electronics) include a few of those in the shop as "Available in store", which is exactly what the live shop does in v1, plus one low-stock and one out-of-stock item per outlet.

**Shared demo order store.** A small module with no imports from register code, used by both entries, keeps demo shop orders in `localStorage` under `shop-demo-orders:v1:<slug>` (versioned, capped at 50 orders, entries expire after 24 hours). The shop demo adapter writes to it at placement; it already mirrors the server's idempotency and error shapes. The merchant demo reads it and listens to the `storage` event, so an order placed in another tab shows up without a reload. A "Reset demo" action clears it (the existing demo reset also does).

**Privacy.** The shop's demo checkout form tells visitors to use made-up details, and the stored order keeps only what the screens need. Orders expire after 24 hours and are cleared by the demo reset and the demo exit.

**Merchant demo.** The demo service gains the shop-admin methods the Online orders screens already call: list, detail, confirm payment, update status, cancel, plus read-only shop settings with the demo shop's values. Stock reserved by open shop orders is derived at read time (on-hand minus reserved) so a demo order visibly reduces availability; cancelling returns it. Confirming payment creates a demo `Order` with the lines, tax and delivery fee through the demo service's existing sale path, so Orders, receipts and returns work on it. Online orders is shown in the demo nav (no longer hidden), and the Settings Shop tab is shown read-only with a "Demo" note.

**Links between the two.** Each demo outlet card in the demo picker links to its shop. The merchant demo's Online orders screen has a "Open this outlet's demo shop" link, and the demo shop's banner links "Back to this outlet's demo" (to `/demo/<slug>`), replacing the current "Back to the demo picker" target when the visitor arrived from an outlet.

**Safety rules kept.** Mode comes only from the URL. The demo adapter never imports the API client's network functions. Demo storage keys never collide with live keys (`shop-demo-*`). The demo banner is on every state, including loading, error and not-found. A test asserts zero `/api/` requests across a full demo flow for each outlet.

## Constraints

- Shop entry size budget: the live `/shop` bundle must not grow; each demo catalogue loads only for its slug.
- Accessibility and visual rules from the online shop design still apply (44px targets, focus not obscured, dark mode, axe clean).
- Money is integer minor units; the demo uses the same pricing helpers as the live shop.

## What is left to the builder

Exact catalogue contents per outlet, storage record shape, the precise demo-service method names (follow the live API client's shop-admin methods), screenshots, and the picker card layout.

## Calls I made (the owner can reverse these)

1. Shared state lives in `localStorage` with a 24-hour expiry rather than `sessionStorage`, so an order placed in one tab appears in the merchant demo opened in another. Cost if wrong: demo orders linger until expiry or reset.
2. Confirming a demo order creates a real demo sale in the merchant demo (not a pretend one). Cost if wrong: more demo-service code.
3. Shop settings in the demo are read-only.
4. `/shop/demo` redirects to `/shop/demo/toys`.
