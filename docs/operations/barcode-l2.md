# PR-L2: identity-preserving barcode and label consolidation

Reuses PR #29 encoder tables and SVG renderer, but preserves the existing catalog importer, stock guards and delivery recovery. Explicit formats reject invalid codes, without padding or changing identifiers. Auto encodes other printable codes using Code 128. Generated 20-prefix codes are merchant-local, not assigned GS1 GTINs.

Migration 0037 creates a tenant-local registry for primary barcodes, SKUs and up to 20 alternate barcodes per variant. Triggers cover inserts and updates including imports and WooCommerce. Cross-variant canonical collisions (ASCII case and zero-prefixed UPC/EAN equivalence) block writes. Existing conflicting data blocks migration; L1 includes a read-only flag. No remote migration performed.

Do not reassign codes while devices are offline. Require full CI, fresh and upgrade migration testing, real browser printing and hardware calibration before release. Physical printer/scanner certification is pending.

The studio provides bounded 50-variant pages, up to 200 labels per print job, thermal 38/50/60 mm and A4 retail/shelf presets. A print-width gate rejects codes whose modules would become too narrow. It does not certify bar height or printer-specific scaling; use 100% scaling and a physical sample before production.
