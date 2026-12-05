# Phase M delivery gates (M1.2–M6)

M1.2 first implementation slice: catalog scan index preserves ambiguous codes, known stock guard for repeat adds, keypad and plus buttons, pay/keyboard/mobile gates, integer-only cart mutations, and same-origin Web Locks ownership before hydration. Backorder policy is based on existing catalog data; no server backorder capability is introduced. Unsupported browsers block rather than silently permit unsafe drafts. Locks are browser-profile and draft-scope local, not distributed across devices. Verify installed PWA and multi-tab behavior with physical devices. No D1 or checkout changes. Remote search, bounded bootstrap, full soak tests remain open. Focus scanner mode now explicitly suppresses name fallback and held sales can be filtered by their saved label. Real Worker browser coverage includes keypad stock guards and same-context competing tabs; awaiting CI.

## Separate subsequent PRs
- M2: server-owned quote with exact price/tax/discount/stock fingerprint; atomic quote consumption or reject before posting; existing idempotency preserved for lost responses; manual tender attestation kept distinct from provider confirmation. Test concurrent price change, split rounding, expired quote and retry, no new charges on uncertain outcomes.
- M3: exchange as linked immutable return and sale with atomic stock/COGS/cash effects, original tender allocation and item-level restock, receipt lookup and return permissions; test concurrent returns and mixed tender, no unsupported payout claims.
- M4: device-local configurable tiles, keyboard shortcuts and held-sale search; no financial bypass.
- M5: narrowly scoped, read-only customer display pairing, expiry/revocation and no PII; never expose merchant credentials or unconfirmed payment success.
- M6: confirmed receipt-only digital share, revocable scoped receipt access, gift receipt redaction, email provider idempotency and retention; never send customer data by default.

All PRs target main independently after prerequisites merge; no feature PR bypasses L3, live payment, offline or WooCommerce gates. Run full CI and real Worker browser suite against exact head and obtain owner review. Keep Obsidian Ember and POS/ERP boundaries; no ledger accounting, expenses or ERP dependencies.
