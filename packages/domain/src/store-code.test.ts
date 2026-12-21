import { describe, expect, it } from 'vitest';
import { encodeBarcode, isValidEan13, isValidUpcA } from './barcode';
import { classifyStoreCode, generateStoreCode, isStoreCode, luhn32, STORE_CODE_ALPHABET } from './store-code';

describe('store-issued Code 128 identifiers', () => {
  it('encodes the check character and detects single-character errors', () => {
    const code = generateStoreCode(() => Uint8Array.from([0,1,2,3,4,5,6,7]));
    expect(code).toBe('SF01234567M');
    expect(encodeBarcode(code).format).toBe('code128');
    expect(classifyStoreCode('2000000000008')).toBe('other');
    expect(() => luhn32('I')).toThrow();
    for (let i=2; i<code.length; i++) for (const ch of STORE_CODE_ALPHABET) {
      if (code[i] !== ch) expect(classifyStoreCode(code.slice(0,i)+ch+code.slice(i+1))).toBe('invalid');
    }
  });
  it('maps the full byte range uniformly and never produces GS1 numbers', () => {
    const counts = new Map<string,number>();
    for (let i=0; i<256; i++) {
      const code=generateStoreCode(n=>new Uint8Array(n).fill(i));
      counts.set(code[2]!, (counts.get(code[2]!)??0)+1);
      expect(isStoreCode(code)).toBe(true);
      expect(isValidEan13(code)||isValidUpcA(code)).toBe(false);
    }
    expect(counts.size).toBe(32);
    expect(new Set(counts.values())).toEqual(new Set([8]));
  });
});
