export const STORE_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function luhn32(data: string): string {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const digit = STORE_CODE_ALPHABET.indexOf(data[data.length - 1 - i]!);
    if (digit === -1) throw new Error('Invalid store-code character.');
    const value = digit * (i % 2 ? 1 : 2);
    sum += Math.floor(value / 32) + value % 32;
  }
  return STORE_CODE_ALPHABET[(32 - sum % 32) % 32]!;
}

export function classifyStoreCode(code: string): 'valid' | 'invalid' | 'other' {
  if (!/^SF[0-9A-HJKMNP-TV-Z]{9}$/.test(code)) return 'other';
  return luhn32(code.slice(2, 10)) === code[10] ? 'valid' : 'invalid';
}

export const isStoreCode = (code: string) => classifyStoreCode(code) === 'valid';

// 256 is a multiple of 32. Every character has exactly eight possible input bytes.
function randomBytes(size: number): Uint8Array {
  const rng = (globalThis as { crypto?: { getRandomValues(bytes: Uint8Array): Uint8Array } }).crypto;
  if (!rng) throw new Error('Secure random source unavailable.');
  return rng.getRandomValues(new Uint8Array(size));
}

export function generateStoreCode(random: (size: number) => Uint8Array = randomBytes): string {
  const bytes = random(8);
  if (bytes.length !== 8) throw new Error('Expected eight random bytes.');
  const data = Array.from(bytes, byte => STORE_CODE_ALPHABET[byte % 32]).join('');
  return 'SF' + data + luhn32(data);
}
