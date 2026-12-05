# Storefront UI1 — Obsidian Ember

Design direction: neutral glossy black, pure-white primary text, BabaBuilds ERP orange accents, compact register and restrained motion. Shared tokens and existing layouts are retained; no transactional logic changes. The dark primary action is contrast-adjusted orange rather than the lighter ERP primitive. Semantic success, warning, error, information and demo states remain distinct. Preserve true product photography; never recolor merchant images. Existing authentication artwork may still contain green pixels; replacement artwork is a separate visual acceptance item.

## Acceptance checklist

- Verify desktop, tablet and phone in both themes, including overflow, keyboard focus, scanner and cart operation.
- Review `/gallery`, sign-in, setup, overview, POS, payments, returns, products, inventory, purchasing, reports, settings and WooCommerce.
- Confirm 44px core POS controls, WCAG AA axe checks, reduced-motion behavior, visible demo labels and theme persistence.
- Verify receipt and label print legibility; confirm no financial, stock, payment or sync behavior changed.
- Capture screenshots via `pnpm --filter @storefront/web e2e:screenshots` and review actual render before merging.
- Follow-up: dedicated original orange/neutral auth artwork and PWA icon asset replacement; density selector, optional scanner sound, payment success animation and richer chart/icon polish after review.
