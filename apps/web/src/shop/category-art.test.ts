import { describe, expect, it } from 'vitest';
import { categoryArt } from './category-art';

const sprite = (index: number) => ({ kind: 'sprite', index });
const icon = (name: string) => ({ kind: 'icon', icon: name });
const letter = (value: string) => ({ kind: 'letter', letter: value });

describe('categoryArt', () => {
  it.each([
    ['Building & Blocks', sprite(0)], ['Soft Toys', sprite(1)], ['Puzzles & Games', sprite(2)], ['Footwear', sprite(11)],
    ['Phone accessories', sprite(23)], ['Phones', sprite(20)], ['PARTY SNACKS', sprite(8)], ['Cold drinks', sprite(8)], ['Cold & allergy', sprite(16)],
    ['Art & Craft', icon('palette')], ['Baby & Toddler', icon('baby')], ['Vehicles', icon('car')], ['Wooden Toys', icon('tree')],
  ])('%s has a clear picture', (name, art) => expect(categoryArt(name)).toEqual(art));

  it.each([
    ['Smartwatches', 'S'], ['Building materials', 'B'], ['Émile', 'É'], ['  zebra', 'Z'], ['', '?'],
  ])('"%s" matches nothing clearly, so it gets its first letter', (name, value) => expect(categoryArt(name)).toEqual(letter(value)));
});
