/**
 * Client-side password stretching so the Cloudflare Worker (10 ms CPU on the Free plan) never runs a slow KDF.
 * The server receives only this 256-bit key and stores a peppered HMAC of it (see apps/api/src/security.ts).
 * Salt is derived from the normalised e-mail, so any device can recompute the same key.
 */
export const PASSWORD_KDF_ITERATIONS = 600_000;
const utf8 = new TextEncoder();

function base64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export async function derivePasswordKey(email: string, password: string, iterations = PASSWORD_KDF_ITERATIONS): Promise<string> {
  const normalised = email.trim().toLowerCase();
  const salt = await crypto.subtle.digest('SHA-256', utf8.encode('storefront-password-kdf-v1:' + normalised));
  const material = await crypto.subtle.importKey('raw', utf8.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, 256);
  return base64Url(new Uint8Array(bits));
}
