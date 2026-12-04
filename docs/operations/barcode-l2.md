# PR-L2: identity-preserving barcode and label consolidation

Reuses the encoder tables and SVG renderer from PR #29, but keeps the complete main-branch importer, schema, stock guards, and delivery recovery unchanged. Explicit formats reject invalid identifiers rather than padding or altering them. Auto uses Code 128 for legacy printable identifiers that do not validate as EAN/UPC. Generated 20-prefix identifiers are restricted to the merchant's own operation; they are not assigned GS1 GTINs. Allocation is tenant scoped, conditional, and audited in a D1 batch; existing values are not replaced.

## Release boundaries

- This slice uses the existing single primary barcode column and its tenant uniqueness index. Multi-barcode aliases and canonical UPC/EAN collision protection across every catalog write path are not implemented. Scanner settings must preserve the stored identifier; do not activate as a general-purpose alias resolver.
- Existing imports, WooCommerce mapping, inventory costing and tracking are unchanged. No migration is added.
- Print at 100%, calibrate media, validate quiet zones, physical module size, and scan a sample from every supported printer/scanner combination. Physical scan certification is pending.
- SVG download is a single vector sample, not a calibrated multi-label page.
- Require CI, fresh and upgrade D1 regression, tenant/auth negative tests, actual print browser tests, and staging acceptance before release. Do not deploy or merge solely on this document.
