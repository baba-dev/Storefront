/**
 * Picks a picture for a category from its name. Sprites are the 25 illustrations in /artwork/categories-v1.webp (5 x 5, row by row).
 * Rules match whole words, most specific first; a name that matches nothing clearly gets its first letter rather than a wrong picture.
 */
export type CategoryIcon = 'palette' | 'baby' | 'car' | 'tree';
export type CategoryArtwork = { kind: 'sprite'; index: number } | { kind: 'icon'; icon: CategoryIcon } | { kind: 'letter'; letter: string };

const RULES: [string, number | CategoryIcon][] = [
  // Phrases that would otherwise be caught by one of their words.
  ['(phone|mobile|computer|laptop|electronics?|tech) accessor(y|ies)|cables?|chargers?', 23],
  ['personal care|soaps?|skin ?care', 24],
  ['cold drinks?|soft drinks?|snacks?|drinks?|beverages?|crisps', 8],
  // Health.
  ['first aid', 19], ['vitamins?|supplements?', 18], ['digestive|digestion', 17], ['cold (&|and) (flu|allergy)|allergy|cough', 16], ['pain|fever|medicines?', 15],
  // Toys and gifts.
  ['party|gifts?|gifting|balloons?', 4], ['soft toys?|plush(ies)?|teddy|teddies|stuffed (toys?|animals?)', 1], ['puzzles?|games?|jigsaws?', 2],
  ['building (sets?|toys?|blocks?)|blocks|bricks', 0],
  ['wooden|wood', 'tree'], ['baby|babies|toddlers?|infants?', 'baby'], ['vehicles?|cars?|trucks?|trains?', 'car'], ['arts?|crafts?|paints?|painting|stationery', 'palette'],
  ['outdoors?|sports?', 3],
  // Groceries and home.
  ['fruits?|vegetables?|produce', 5], ['dairy|bakery|bread|milk', 6], ['staples|rice|grains?|flour|pulses', 7], ['household|cleaning|laundry', 9],
  // Fashion and beauty.
  ['footwear|shoes?|sneakers', 11], ['apparel|clothing|clothes|shirts?|t-shirts?|fashion', 10], ['bags?|handbags?|accessories', 12], ['beauty|perfumes?|fragrances?|cosmetics', 14],
  // Food service and electronics.
  ['food|coffee|cafe|sandwiches', 13], ['phones?|mobiles?|smartphones?', 20], ['computers?|laptops?', 21], ['tvs?|audio|headphones?|speakers?', 22],
];
const COMPILED = RULES.map(([words, art]) => [new RegExp(`\\b(${words})\\b`, 'i'), art] as const);

export function categoryArt(name: string): CategoryArtwork {
  const art = COMPILED.find(([words]) => words.test(name))?.[1];
  if (typeof art === 'number') return { kind: 'sprite', index: art };
  if (art) return { kind: 'icon', icon: art };
  return { kind: 'letter', letter: Array.from(name.trim())[0]?.toUpperCase() ?? '?' };
}
