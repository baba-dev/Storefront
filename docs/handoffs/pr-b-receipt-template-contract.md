# PR-B → PR-A: receipt template contract requests

Status: **API implemented with migration 0049**. The designer sends the full v1 object. Null clears it and omission preserves it. Standard shares carry receiptTemplate, optional logoUrl and storeContact, and optional imageUrl and shortDescription on lines. PR-B still needs to render those additions on the public page. The web app (PR-B) is built and tested against these shapes in demo mode and against a mocked live adapter (`apps/web/src/api/receipt-live.test.ts`). On older servers, live mode degrades to the Simple receipt: unknown/absent fields are ignored and nothing breaks.

## 1. Organization template
- `organizations.receipt_template` (TEXT, JSON). `PATCH /organization` accepts `receiptTemplate` (object); `GET /organization` and `/auth/me` return it.
- Shape (web type: `apps/web/src/lib/receipt/template.ts`): `{ version: 1, preset: 'simple'|'beautiful'|'detailed', accent: '#rrggbb', logoAssetId: string|null, show: {logo,storeContact,taxId,customer,sku,productImage,productDescription,taxBreakdown,payments,qr,warranty,signature: boolean}, texts: {header ≤240, footer ≤400, warrantyNotes ≤600, terms ≤800}, signature: {customer,authorised: boolean, label ≤60}, defaultPaper: 'thermal'|'a4' }`.
- Validate with Zod; reject oversized text and non-hex accent; treat unknown keys as ignorable. Plain text only.
- `logoAssetId` must reference an org-owned `media_assets` row. Return `logoUrl` (derived) alongside.
- Permission: same as other receipt settings (`members:manage`/owner-manager).

## 2. Store contact
- `stores.phone`, `stores.email`, `stores.website` (nullable TEXT, ≤30/120/120). Accept on `POST/PATCH /stores`; return in store objects.

## 3. Receipt endpoint
`GET /orders/:id/receipt` additionally returns: `organization.receiptTemplate`, `organization.logoUrl`, `store.phone|email|website`, and per line `imageUrl` (product image URL or null) and `shortDescription` (product description, trimmed to ~140 chars). Cost fields stay stripped as today.

## 4. Public share snapshot (`/receipt-shares`)
The public page has no session, so it cannot fetch `/media/:id`. The snapshot must embed: the resolved template, a small inlined logo (data URI ≤ 100 KB, or a signed public URL), line thumbnails and short descriptions when the template shows them. Gift snapshots must stay price-free and image-free.

## 5. Media
Logo upload reuses `POST /media` (PNG/JPEG/WebP ≤ 2 MB). The web client resizes to ≤ 400 px wide first. Receipts need the logo readable server-side; no new endpoint required.
