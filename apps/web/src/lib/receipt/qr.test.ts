import { describe, expect, it } from 'vitest';
import { qrModules } from './qr';

describe('qrModules', () => {
  it('returns a deterministic square matrix', () => {
    const a = qrModules('https://x.test/shared-receipt#abc');
    const b = qrModules('https://x.test/shared-receipt#abc');
    expect(a.length).toBeGreaterThanOrEqual(21);
    expect(a.every((row) => row.length === a.length)).toBe(true);
    expect(a).toEqual(b);
  });
  it('differs for different input', () => {
    expect(qrModules('https://x.test/a')).not.toEqual(qrModules('https://x.test/b'));
  });
});
