# PR-B — Claude frontend delivery track

**Owner:** Claude Code. **Issue:** https://github.com/baba-dev/Storefront/issues/3

Read CLAUDE.md, AGENTS.md, docs/api-contract.md and docs/parallel-delivery.md. PR-B must avoid migrations and server route edits (owned by PR-A).

## Initial branch work
- Typed same-origin fetch client with explicit cookie, CSRF and idempotency-key support.
- Dexie cache/draft schema with account/tenant/store scoped records and purge helpers.
- Both are infrastructure only: no real auth, offline payments or commerce operations are active yet.

## Execution target
Build the complete production-quality POS and merchant back office, replacing isolated demo screens with authenticated API-backed workflows. Preserve the Warm Minimal visual language, dark mode, keyboard scanner behavior and mobile/tablet responsiveness.

## Critical requirements
- Do not expose API secrets or persist session tokens to localStorage.
- Never mark pending offline sales as server-confirmed.
- No payment success without server confirmation or explicit cashier-confirmed cash/manual tender.
- New views must gracefully handle 401, 403, 409 stock conflicts, 422 validation failures, 429 quotas and 503 service interruptions.
- Test desktop, tablet and phone layouts, screen readers, mouse-less keyboard and barcode scanning.
- Keep demo fixtures isolated to preview/demo mode.

See GitHub issue #3 for the full phase checklist and definition of done.

## Delivery status (see PR description for test results)
Implemented: design system (`packages/ui`), sign-in/up/recovery UI, onboarding wizard, register (scanner, search, cart, holds, discounts,
customers, cash/manual tender, receipts, shifts, returns), merchant screens, offline cache + unsynced-sale queue, PWA shell, demo sandbox,
component gallery (`/gallery`), unit/component/E2E/axe tests. Contract assumptions and gaps: `docs/handoffs/pr-b-contract-notes.md`.
