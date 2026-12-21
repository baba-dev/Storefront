import { receiptTemplateSchema, type ReceiptTemplate } from '@storefront/contracts';
import type { ApiContext } from './types';

export function receiptSettings(raw: string | null) {
  const receiptTemplate = raw ? receiptTemplateSchema.safeParse(JSON.parse(raw)).data ?? null : null;
  return { receiptTemplate, logoUrl: receiptTemplate?.logoAssetId ? '/api/v1/media/' + receiptTemplate.logoAssetId : null };
}

// Only presentation metadata comes from today's catalog. All sale values stay on order_items.
export async function receiptProducts(c: ApiContext, org: string, orderId: string) {
  const { results } = await c.env.DB.prepare(`SELECT oi.id, m.id AS assetId,
    NULLIF(substr(trim(pr.description),1,140),'') AS shortDescription
    FROM orders o JOIN order_items oi ON oi.order_id=o.id
    JOIN variants v ON v.id=oi.variant_id AND v.organization_id=o.organization_id
    JOIN products pr ON pr.id=v.product_id AND pr.organization_id=o.organization_id
    LEFT JOIN media_assets m ON m.id=pr.image_asset_id AND m.organization_id=o.organization_id
    WHERE o.organization_id=? AND o.id=?`).bind(org, orderId)
    .all<{id:string; assetId:string|null; shortDescription:string|null}>();
  return new Map(results.map(row => [row.id, row]));
}

type Asset = { id:string; key:string; mime:string; size:number };
async function inlineImage(bucket: R2Bucket, asset: Asset) {
  try {
    const object = await bucket.get(asset.key);
    if (!object || object.size !== asset.size) return null;
    const bytes = new Uint8Array(await object.arrayBuffer());
    let binary = '';
    for (let i=0; i<bytes.length; i+=4096) binary += String.fromCharCode(...bytes.subarray(i,i+4096));
    return 'data:' + asset.mime + ';base64,' + btoa(binary);
  } catch { return null; } // Optional media must never block a receipt.
}

// Bound reads and encoded bytes, including repeated lines. Never expose a private media ID or URL.
export async function shareImages(c: ApiContext, org: string, template: ReceiptTemplate, products: Awaited<ReturnType<typeof receiptProducts>>) {
  const bucket = c.env.MEDIA;
  const ids = new Set<string>();
  if (template.show.logo && template.logoAssetId) ids.add(template.logoAssetId);
  if (template.show.productImage) for (const product of products.values()) {
    if (ids.size >= 8) break;
    if (product.assetId) ids.add(product.assetId);
  }
  const images = new Map<string,string>();
  if (bucket && ids.size) {
    const { results } = await c.env.DB.prepare(`SELECT id,object_key AS key,content_type AS mime,byte_size AS size
      FROM media_assets WHERE organization_id=? AND id IN (${[...ids].map(() => '?').join(',')})
      AND content_type IN ('image/png','image/jpeg','image/webp') AND byte_size BETWEEN 1 AND 74970`)
      .bind(org,...ids).all<Asset>();
    for (const asset of results) {
      const uri = await inlineImage(bucket,asset);
      if (uri) images.set(asset.id,uri);
    }
  }
  let remaining = 400000;
  return (id: string | null) => {
    const uri = id && images.get(id);
    if (!uri || uri.length > remaining) return null;
    remaining -= uri.length;
    return uri;
  };
}
