# Storefront

A standalone retail POS SaaS powered by Cloudflare Workers, D1 and R2, with optional WooCommerce integration.

> **Staging release:** The live API supports authenticated merchants, local cash-attested transactions, inventory and ledger operations. Demo mode is separate and illustrative. Production merchant use remains NO-GO until the protected migration, backup, exact-release and operational acceptance gates pass.

## Stack

- React 19, Vite, TypeScript, Tailwind CSS 4 and shadcn-compatible design tokens
- Hono API running on Cloudflare Workers
- D1 SQLite and Drizzle ORM, R2 reserved for media
- pnpm workspaces; shared domain and API contracts
- Local development with Vite proxy to Wrangler

## Quick start

1. Install Node 24 and Corepack, then run \`corepack enable\`.
2. Run \`pnpm install\`.
3. In one terminal: \`pnpm dev:api\`.
4. In another terminal: \`pnpm db:local\` once, then \`pnpm dev:web\`.
5. Open http://localhost:5173. Health endpoint: http://localhost:5173/api/health.

Local D1 is provisioned automatically by Wrangler. For remote deployment, create a real D1 database, replace the placeholder database_id in \`apps/api/wrangler.jsonc\`, follow the protected schema change and deployment workflows in docs/operations/staging-l3-acceptance.md; never bypass the migration gate.

See \`docs/architecture.md\` for safety boundaries, \`docs/parallel-delivery.md\` for PR ownership, \`docs/deployment.md\` for deployment instructions, and \`docs/operations/staging-readiness.md\` for staging migration approval and monitored acceptance.

## Demo shops

Open `/demo` to pick one of five sample shops, or link straight to one with `/demo/<slug>`. Each runs entirely in the visitor's browser: no server, no real data, and a demo banner on every screen. The banner's **Try this** button lists what to try and can reset the shop or switch to another.

| Link | Shop | Orders | Highlights |
|------|------|--------|------------|
| `/demo/toys` | Tinker Town Toys | 214 | bundles, gift wrap service |
| `/demo/grocers` | Green Basket Grocers | 342 | weighted produce, 11 expiry batches |
| `/demo/mall` | Orchid Square Mall | 419 | 3 stores, split payments |
| `/demo/pharmacy` | CareWell Pharmacy | 204 | 29 batches, one expired lot, one near-expiry lot |
| `/demo/electronics` | Circuit City Electronics | 136 | 289 IMEI/serial units with warranty, bundles |

Each shop is a seeded profile in `apps/web/src/api/demo/profiles/`. The same visitor always sees the same data, history ends yesterday evening, and expiry dates are relative to today. `/demo/classic` is the original generic demo, kept for tests and not listed.

## Online shop

An optional public shop for the deployment's single merchant: shoppers browse, fill a cart and check out as guests at `/shop`. No payment is taken online. They pay by UPI, cash or at pickup, and the merchant confirms each payment by hand, which turns the order into a normal sale. Orders reserve real stock. Each demo outlet (toys, grocers, mall, pharmacy, electronics) also has its own sample shop at `/shop/demo/<outlet>` that runs in the browser with no server. Orders placed there are kept in the visitor's browser for 24 hours and appear under Online orders in that outlet's demo, where they can be confirmed (which creates a demo sale) or cancelled. Nothing reaches a real shop.

The shop belongs to one organization only: the oldest one on the deployment, or the one named by the `SHOP_ORGANIZATION_ID` variable (see `docs/deployment.md`); other organizations cannot open it.

Merchant steps: sign in, open **Settings, Shop**, choose the store, delivery fee and payment options (add a UPI id for UPI), switch **Shop is open** on, and share the link. New orders appear under **Online orders** (needs the `shop:manage` permission, which owners and managers have); confirm payment, move the order along or cancel it there. Every product is visible by default; hide one from its product screen. Only simple items can be bought online (no serial, batch, bundle or weighed items). The API is in `docs/api-contract.md` and the rollout notes are in `docs/deployment.md`.

## Scripts

- \`pnpm dev:api\` — Wrangler local API on port 8787
- \`pnpm dev:web\` — Vite SPA on port 5173, proxy /api to Wrangler
- \`pnpm db:local\` — apply migrations to local D1
- \`pnpm build\` — production SPA build plus Worker TypeScript checks
- \`pnpm typecheck\` — typecheck the monorepo
- \`pnpm test\` — run domain unit tests

The deploy command intentionally requires human-managed Cloudflare account setup. No credentials or database IDs are stored in this repository.
