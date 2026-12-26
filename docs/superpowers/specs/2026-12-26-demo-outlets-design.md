# Demo outlets: five browser-sandbox demo shops (design)

Status: approved by the owner in conversation on 2026-12-26.

## Intent
Prospective merchants should open the POS with no signup and land in a realistic, already-populated shop that shows off one capability. Today there is a single generic demo ("Demo Retail Co.", 12 products, almost no order history).

## Goals
- A demo picker at `/demo` with five outlet cards (one-line highlight each) and deep links `/demo/<slug>`.
- Five seeded outlets with exact order counts and highlights:

| Slug | Outlet | Orders | Highlights |
|------|--------|--------|------------|
| toys | Tinker Town Toys | 214 | bundles, gift wrap service |
| grocers | Green Basket Grocers | 342 | weighted produce, 11 expiry batches |
| mall | Orchid Square Mall | 419 | 3 stores, split payments |
| pharmacy | CareWell Pharmacy | 204 | 29 batches incl. one expired lot and one near-expiry lot |
| electronics | Circuit City Electronics | 136 | 289 IMEI/serial items with warranty, plus a bundle |

- Deterministic: each outlet's catalog and order history come from a fixed random seed, so a visitor always sees the same data and tests/screenshots are stable.
- Dates are anchored to "today" at load time, so the expired and near-expiry lots never go stale.
- Per-outlet "Try this" checklist and a Reset button (restores the seeded state).
- Playwright and unit tests per profile: counts, highlights, one happy-path checkout.

## Non-goals
- No server, no shared hosted demo tenants, no persistence across browsers.
- No new commerce features: serials, batches, bundles, weighted items and split tenders already exist in the demo service.
- No changes to `apps/api`, `packages/db`, `packages/domain`, `packages/contracts` (owned by PR-A).

## Anti-goals
- Demo data leaking into real merchant data, or demo being mistaken for live (AGENTS.md invariants 4 and 9). The existing banner, `[DEMO]` title, `data-mode="demo"` and receipt labels stay and apply to every outlet.
- Shipping 1,315 orders to every visitor: only the chosen outlet's profile is downloaded (code-split).

## Constraints
- Primary files: `apps/web/**`, `packages/ui/**`. Money is integer minor units. Demo remains lazy-loaded behind an explicit user action.
- Existing e2e (`demo-register.spec.ts`) keeps passing; the current generic demo remains reachable or is mapped to a profile (builder's call, see below).

## Approaches considered
1. **Browser sandbox with seeded profiles (chosen).** Zero hosting cost, no data-leak surface, per-visitor isolation. Trade-off: no shared state, demo logic lives in the client bundle (code-split).
2. Shared hosted demo tenants on the real API. Trade-off: closest to production, but needs server-side tenant reset, abuse limits, and risks mixing visitors' test sales. Rejected by the owner.

## Design
- `apps/web/src/api/demo/profiles/` with one module per outlet exporting a `DemoProfile` (org, stores, registers, categories, products/variants, customers, team, serials, batches, bundles, checklist) and a seeded order generator (e.g. mulberry32 PRNG) producing the exact order count over the last 90 days with weekday/weekend peaks, mixed tenders (split payments for mall) and sensible returns.
- The demo service loads a profile via dynamic import and initialises its in-memory db from it; `demoControls` gains `reset()`.
- Router: `/demo` renders the picker; `/demo/:slug` enters that profile then navigates to `/pos`. Sign-in page "Explore the demo" links to `/demo`.
- Guarantees enforced by profile tests: order count equals the table; 11 batches (grocers); 29 batches with at least one past-expiry and one expiring within 30 days (pharmacy); 3 stores and at least some multi-tender orders (mall); 289 serial units with warranty and one bundle (electronics); bundles and a gift-wrap service item (toys).

## Left to the builder
- Product names, prices (INR), staff names, order mix and checklist copy per outlet.
- Whether the legacy generic demo is kept as a sixth profile or retired.
- Visual design of the picker cards within Warm Minimal / dark-mode rules.
