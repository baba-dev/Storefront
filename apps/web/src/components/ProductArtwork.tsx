import { useState } from 'react';
import { Package } from 'lucide-react';
import { useSession } from '../state/session';

// Exact demo variant IDs only. Never infer sample photos from a merchant's product name.
const demoTiles = [0, 1, 2, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10, 11];
// Category illustrations are labelled and confined to the seeded demo namespaces.
// A merchant's own photo always takes precedence, including in the demo editor.
const demoCategories = [
  'Building sets', 'Soft toys', 'Games & puzzles', 'Outdoor', 'Party & gifting',
  'Fresh produce', 'Dairy & bakery', 'Staples', 'Snacks & drinks', 'Household',
  'Apparel', 'Footwear', 'Accessories', 'Food & drink', 'Beauty',
  'Pain & fever', 'Cold & allergy', 'Digestive', 'Vitamins', 'First aid',
  'Phones', 'Computers', 'TV & audio', 'Electronics accessories', 'Personal care',
];
export function hasDemoCategoryArt(id: string | null | undefined) {
  return /^0000000[3-7]-0000-4000-8000-\d{12}$/.test(id ?? '');
}

function categoryTile(variantId: string, category: string) {
  if (!hasDemoCategoryArt(variantId)) return -1;
  const electronics = variantId.startsWith('00000007-');
  return demoCategories.indexOf(electronics && category === 'Accessories' ? 'Electronics accessories' : category);
}

export function ProductArtwork({ name, category, variantId, imageUrl, compact = false }: {
  name: string; category?: string; variantId?: string; imageUrl?: string | null; compact?: boolean;
}) {
  const { mode } = useSession();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const variant = Number(variantId?.slice(-12));
  const tile = mode === 'demo' && variantId === `00000000-0000-4000-8000-${String(variant).padStart(12, '0')}` ? demoTiles[variant - 201] : undefined;
  const className = `product-art${compact ? ' product-art-compact' : ''}`;
  if (imageUrl && imageUrl !== failedUrl) return <span className={className} aria-hidden><img src={imageUrl} alt="" loading="lazy" decoding="async" onError={() => setFailedUrl(imageUrl)} /></span>;
  if (tile !== undefined) return <span className={`${className} product-art-demo`} aria-hidden><span className="product-packshot" style={{ backgroundPosition: `${(tile % 4) * 100 / 3}% ${Math.floor(tile / 4) * 50}%` }} /></span>;
  const icon = mode === 'demo' && category && variantId ? categoryTile(variantId, category) : -1;
  if (icon >= 0) {
    const offset = { left: `${-(icon % 5) * 100}%`, top: `${-Math.floor(icon / 5) * 100}%` };
    return <span className={`${className} category-art`} aria-hidden="true">
      <span className="category-symbol">
        <img src="/artwork/categories-v1.webp" alt="" decoding="async" loading="lazy" style={offset} />
      </span>
      {!compact && <span className="category-caption">{category}</span>}
    </span>;
  }
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => Array.from(word)[0]).join('').toUpperCase();
  return <span className={`${className} product-art-fallback`} aria-hidden><Package size={compact ? 20 : 30} strokeWidth={1.3} /><span>{initials}</span></span>;
}
