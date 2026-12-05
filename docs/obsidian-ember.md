# Storefront UI1 — Obsidian Ember

Neutral glossy black, pure-white primary text, BabaBuilds ERP orange accents, comfortable and compact register layouts and restrained motion. The dark primary action is contrast-adjusted orange. Success, warning, error, information and demo states remain distinct. The original decorative artwork is replaced by an authored local vector; merchant product photos remain unmodified. Payment animation appears only when a server-confirmed receipt exists. Device preferences persist without affecting the sale. Optional scanner confirmation audio is off by default, is best-effort, and never blocks a sale or plays for a payment. Physical scanner, audio and installed PWA behavior still require device acceptance.

## Release gates

- General CI and real Worker browser gate must pass on the final head, including the existing axe AA, scanner, money, offline, return and receipt tests.
- New tests verify exact palette, persisted density, cart preservation, OS theme changes and reduced motion.
- PR workflow captures and uploads light/dark screenshots across desktop, tablet and phone for human visual review. Inspect sign-in, overview, register, payment and management workspaces; screenshots are evidence, not automatic visual approval.
- Receipt and label print paths remain unchanged. The service worker cache version is bumped to refresh branded static assets while retaining user-controlled activation and the network-only API policy. No API, migration or payment state changes.
