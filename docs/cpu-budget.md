# Workers Free CPU budget

Staging (pos.bababuilds.com) runs on the Cloudflare Workers **Free** plan: **10 ms CPU per request**, 100k requests/day,
D1 5M row reads / 100k row writes per day. Static assets (the whole SPA/PWA) are free and unlimited.
Time spent waiting on D1 or `fetch` is I/O and does not count; JavaScript, JSON, crypto and bundle startup do.

## Rules for code in `apps/api`
1. **No slow KDFs in the Worker.** PBKDF2 at 210k iterations costs ~40 ms. Passwords are stretched in the browser
   (`apps/web/src/lib/passwordKdf.ts`, PBKDF2-SHA256, 600k iterations, salt from the e-mail) and the Worker stores a peppered
   HMAC of the derived `passwordKey` (`apps/api/src/security.ts`, ~0.1 ms). Raw `password` bodies are accepted only with
   `APP_ENV=development` (local tests); staging/production answer `422 PASSWORD_KEY_REQUIRED`.
2. Keep per-request work to a few D1 statements; prefer `DB.batch` and indexed lookups. Avoid large JSON transforms or
   per-row loops over unbounded result sets.
3. Keep the Worker bundle small (cold isolates parse it): the gate fails above 1.4 MB.

## CI gate: `tests/cpu-budget.mjs`
Runs on every PR in the `validate` job after the API smoke test, against local `wrangler dev` + D1:
- **Static**: fails on any KDF/iteration constant >= 50,000 in `apps/api/src` (opt out for development-only code with a
  `cpu-budget-allow` comment) and on a Worker bundle over the size limit.
- **Runtime**: drives health, auth, catalog reads and writes, divides workerd CPU (`/proc`) by request count, subtracts a
  no-op baseline (Miniflare proxy and D1 simulator overhead that Cloudflare does not bill) and fails above
  `CPU_BUDGET_MS` (default 8 ms net).
- Tune with `CPU_BUDGET_MS` / `MAX_BUNDLE_BYTES`. Local run: start `wrangler dev --local --port 8787`, then
  `node tests/cpu-budget.mjs`.

Remaining limits: local CPU is a proxy, not Cloudflare's meter. After deploys, check real numbers in the dashboard
(Workers & Pages > storefront-pos-staging > Metrics > CPU time) or the GraphQL `workersInvocationsAdaptive` quantiles.

### Customer wallets

Budget one wallet event and one audit record per adjustment or participating sale/return leg. Exchanges can post two legs. Existing order items store point allocations. Customer reads use the organization/customer/revision index and bounded 20-entry pages. Liability reporting aggregates organization history and displays ten recent point shortfalls. Monitor D1 rows read, rows written, storage and report latency as history grows. The local CPU gate samples common API routes and does not measure a full merchant wallet history.
