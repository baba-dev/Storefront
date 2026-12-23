import { describe, expect, it } from 'vitest';
import { isValidEan13, isValidUpcA } from '@storefront/domain';
import { STORE_CODE_ALPHABET, generateStoreCode, isStoreCode, luhn32 } from './store-code';

describe('store codes', () => {
  it('generates 10,000 well-formed codes that can never be EAN/UPC or scale-like', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 10000; i++) {
      const c = generateStoreCode();
      expect(c).toMatch(/^SF[0-9A-HJKMNP-TV-Z]{9}$/);
      expect(isStoreCode(c)).toBe(true);
      expect(isValidEan13(c) || isValidUpcA(c)).toBe(false);
      expect(c.startsWith('2')).toBe(false);
      seen.add(c);
    }
    expect(seen.size).toBe(10000);
  });
  it('detects every single-character substitution', () => {
    const code = generateStoreCode();
    for (let i = 2; i < code.length; i++) for (const ch of STORE_CODE_ALPHABET) {
      if (ch === code[i]) continue;
      expect(isStoreCode(code.slice(0, i) + ch + code.slice(i + 1))).toBe(false);
    }
  });
  it('luhn32 returns one alphabet character', () => expect(STORE_CODE_ALPHABET).toContain(luhn32('7K4Q9M2X')));
  it('rejects random bytes >= 224 so sampling is unbiased', () => {
    const calls: number[] = [];
    let first = true;
    const random = (n: number) => { calls.push(n); const out = new Uint8Array(n); out.fill(first ? 250 : 5); first = false; return out; };
    const c = generateStoreCode(random);
    expect(isStoreCode(c)).toBe(true);
    expect(c.slice(2, 10)).toBe('55555555'); // all 250s rejected; 5 → alphabet[5]
    expect(calls.length).toBeGreaterThan(1);
  });
  it('is case-insensitive-safe: lowercase input is not a store code', () => expect(isStoreCode(generateStoreCode().toLowerCase())).toBe(false));
});
