import { Baby, Car, Palette, TreePine } from 'lucide-react';
import { categoryArt, type CategoryIcon } from '../category-art';

const ICONS: Record<CategoryIcon, typeof Baby> = { palette: Palette, baby: Baby, car: Car, tree: TreePine };

/** A decorative picture of a category. With `caption` it also names the category, so on a product it does not pass for a photo of that product. */
export function CategoryArt({ name, caption = false }: { name: string; caption?: boolean }) {
  const art = categoryArt(name);
  const Icon = art.kind === 'icon' ? ICONS[art.icon] : null;
  return (
    <span className={`shop-art shop-art-${art.kind}`} aria-hidden="true">
      <span className="shop-art-pic" style={art.kind === 'sprite' ? { backgroundPosition: `${(art.index % 5) * 25}% ${Math.floor(art.index / 5) * 25}%` } : undefined}>
        {Icon && <Icon strokeWidth={1.6} />}
        {art.kind === 'letter' && art.letter}
      </span>
      {caption && <span className="shop-art-caption">{name}</span>}
    </span>
  );
}
