import { describe, expect, it } from 'vitest';
import { derivePasswordKey, PASSWORD_KDF_ITERATIONS } from './passwordKdf';

describe('derivePasswordKey', () => {
  const pw = 'correct horse battery staple';
  it('is deterministic and matches the server pattern (43 url-safe chars)', async () => {
    const a = await derivePasswordKey('Owner@Example.test', pw, 1000);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await derivePasswordKey('  owner@example.test ', pw, 1000)).toBe(a); // e-mail normalised like the API
  });
  it('depends on both e-mail and password and never echoes the password', async () => {
    const a = await derivePasswordKey('a@example.test', pw, 1000);
    expect(await derivePasswordKey('b@example.test', pw, 1000)).not.toBe(a);
    expect(await derivePasswordKey('a@example.test', pw + '!', 1000)).not.toBe(a);
    expect(a).not.toContain('horse');
  });
  it('keeps the work factor high enough to replace the server-side KDF', () => {
    expect(PASSWORD_KDF_ITERATIONS).toBeGreaterThanOrEqual(600_000);
  });
});
