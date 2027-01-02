# Reporting and management upgrade — design

Date: 2026-12-26. Status: approved by the owner ("take in PR-A and proceed; ignore the subdivision; reports detailed, formatted, user friendly"). API, migration, shared types and web UI are delivered together.

## Intent
Storefront is redeployed once per client (single-tenant per deployment, not a SaaS). A merchant should be able to run the shop from the admin: see how today compares with the last period, find any order, product or customer quickly, export what they see, and have reports arrive by email. This is the reporting depth a WooCommerce admin does not give out of the box.

## Goals
1. **Period comparison** on the overview and reports: each headline figure shows change versus the previous period of equal length.
2. **More reports**: category, customer, tax by rate, register cash-up, stock health. All server-computed, tenant scoped, `reports:read`.
3. **CSV export** on orders, products, inventory, customers and every report tab.
4. **Stackable, saveable filters**: a shared filter bar with removable chips, and per-user saved views stored on the server.
5. **Server-side filtering and paging** for orders (and customers/products where the API supports it).
6. **Scheduled emailed reports**: daily or weekly summary, sent by the existing 15-minute cron through the existing SMTP/Resend path.
7. **Cashier and cash-up emphasis**: register variance, discounts and refunds by cashier surfaced as first-class report tabs.
8. **Stock-health panel**: out of stock, low stock, dead stock and days of cover, on the overview and as a report tab.
9. **Help tooltips** wherever a figure or control needs explaining, through one accessible tooltip component.

## Non-goals
- No multi-tenant features, no billing.
- No payment-gateway reporting; tender amounts stay cashier-attested.
- No PDF export; print uses the browser's print stylesheet.
- Emailed reports are plain text (the mail path sends text only); no attachments.

## Anti-goals
- Do not invent numbers client-side. Demo mode computes from demo data and is labelled as demo; live mode reads only the server.
- Do not weaken tenant isolation: every query filters by `organization_id` from the session.

## Approaches considered
- **A. Client-side aggregation from the orders list.** Fast to build, wrong at scale, and duplicates money maths in the browser. Rejected.
- **B. One generic report endpoint with a query language.** Flexible but hard to secure, test and tune for the D1 CPU budget. Rejected.
- **C. (chosen) Purpose-built endpoints in a new `reports.ts` module**, one query set per report, reusing the existing margin and timezone helpers. Saved views and schedules are small CRUD tables. The web adds a shared `FilterBar`, `Tooltip`, `Delta` and report tab shell in `packages/ui` and `apps/web`.

## Design
### API (`apps/api`)
- Migration `0051_reporting.sql`: `saved_views`, `report_schedules`.
- `src/reports.ts` router (mounted with `sales`): `GET /reports/categories|customers|taxes|registers|stock-health`, `GET/POST/DELETE /saved-views`, `GET/POST/PATCH/DELETE /report-schedules`.
- `GET /orders` gains `cashierId`, `method`, `minMinor`, `maxMinor`.
- `scheduled()` also runs due report schedules; a schedule records `last_run_at` and `last_status` so a failure is visible and a schedule is never sent twice for the same window.
- All new routes registered in `tests/route-policy.mjs`.

### Web (`apps/web`, `packages/ui`)
- `packages/ui`: `Tooltip`/`InfoTip` (hover, focus, tap, Escape, `aria-describedby`), `Delta` badge, `Segmented` control, `FilterChips`.
- Reports page becomes tabbed (Overview, Sales, Products, Categories, Customers, Taxes, Staff and cash-up, Stock health, Scheduled) with a sticky filter bar, a compare toggle and per-tab CSV export.
- Orders, Products, Inventory and Customers get the filter bar, saved views and export.
- Overview shows deltas and a "needs attention" stock panel.
- Demo service implements every new method over demo data.

## Left to the builder
Exact column choices, SQL tuning, copy and spacing within the existing Warm Minimal tokens, and test layout.
