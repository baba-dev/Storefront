# Receipt templates

Merchants choose how receipts look in **Settings → Receipts** (owner/manager).

## Presets
- **Simple** — today's black-and-white receipt; default for every business. Best for 80 mm thermal rolls.
- **Beautiful** — accent colour, bundled modern font, product thumbnails and short descriptions.
- **Detailed Invoice** — A4 tax invoice: store and customer blocks, tax breakdown table, per-item warranty, terms, signature lines. At thermal width it falls back to a compact list.

Switching preset applies that preset's section toggles and accent; texts, logo and store contact are kept.

## What can be configured
Header, footer, warranty information, terms (plain text, capped at 240/400/600/800 characters); logo (PNG/JPEG/WebP, resized to 400 px wide, ≤ 2 MB); accent colour (darkened automatically if it is under 4.5:1 contrast on white); store phone/email/website (per store); section toggles (logo, store contact, tax ID, customer, SKU, product images, descriptions, tax breakdown, payments, QR, warranty, signature); customer and authorised-signatory signature lines; default paper size.

## Outputs
One view model (`apps/web/src/lib/receipt/model.ts`) feeds the on-screen/print renderer, plain-text share/copy and ESC/POS. Simple output is byte-identical to the pre-template receipt (golden tests in `lib/receipt/outputs.test.ts`).

- **Demo and provisional labels** appear on every preset and output.
- **Gift receipts** are price-free and image-free on every preset.
- **QR code** appears only when a private receipt link already exists for the order (created from the receipt dialog); printing never creates a link by itself.
- **Thermal ESC/POS** is text only: no colour, images or QR. Detailed adds contact, warranty notes, terms and signature lines. Logo rasterisation is not implemented yet.
- **Offline:** a missing logo or thumbnail is skipped; the receipt still renders and prints.

## Server rollout

Apply additive migration 0049 through the protected migration workflow before releasing the Worker. Existing templates default to null. Rolling the Worker back leaves the nullable columns and existing immutable shares in place. Verify the MEDIA binding separately for uploads.

Standard shares freeze the current configuration and visible product details at issue time. They inline up to eight distinct small PNG/JPEG/WebP assets, with a 100,000-character limit per data URL and 400,000 total per snapshot. Missing or oversized media is omitted. The Worker does no image resizing. Gift shares never include template text, contact, images or monetary fields. The current public page reads the original fields only. PR-B can render the new fields without authenticated media requests.
