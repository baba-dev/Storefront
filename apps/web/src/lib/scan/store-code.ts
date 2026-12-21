/** Crockford base32 without I, L, O, U. */
export const STORE_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const N = STORE_CODE_ALPHABET.length;

/** Luhn mod-32 check character: double every second char starting from the rightmost data char. */
export function luhn32(data: string): string {
  let factor = 2;
  let sum = 0;
  for (let i = data.length - 1; i >= 0; i -= 1) {
    const point = STORE_CODE_ALPHABET.indexOf(data[i]!);
    if (point < 0) throw new Error('Invalid store-code character.');
    const addend = factor * point;
    factor = factor === 2 ? 1 : 2;
    sum += Math.floor(addend / N) + (addend % N);
  }
  return STORE_CODE_ALPHABET[(N - (sum % N)) % N]!;
}

export function isStoreCode(code: string): boolean {
  return /^SF[0-9A-HJKMNP-TV-Z]{9}$/.test(code) && luhn32(code.slice(2, 10)) === code[10];
}

const defaultRandom = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n));

/** `SF` + 8 unbiased random base32 characters + check character. Uniqueness is the database's job. */
export function generateStoreCode(random: (n: number) => Uint8Array = defaultRandom): string {
  let data = '';
  while (data.length < 8) {
    for (const byte of random(16)) {
      if (byte < 224 && data.length < 8) data += STORE_CODE_ALPHABET[byte % N]; // 224 = 7 × 32: no modulo bias
    }
  }
  return `SF${data}${luhn32(data)}`;
}
