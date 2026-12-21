import { describe, expect, it } from 'vitest';
import { classifyCode } from './classify';
import { generateStoreCode } from './store-code';

const plus = new Set(['12345']);
describe('classifyCode', () => {
  it.each([
    ['4006381333931', 'ean13', 'ok', true],
    ['036000291452', 'upca', 'ok', true],
    ['96385074', 'ean8', 'ok', true],
    ['4006381333932', 'numeric-bad-check', 'warn', true],
    ['2012345000018', 'scale-like', 'error', false],
    ['2099999000014', 'legacy-store', 'warn', true],
    ['ABC-123', 'code128', 'ok', true],
    ['', 'invalid', 'error', false],
  ] as const)('%s → %s', (code, kind, severity, canLink) => {
    const info = classifyCode(code, { weightedPlus: plus });
    expect({ kind: info.kind, severity: info.severity, canLink: info.canLink }).toEqual({ kind, severity, canLink });
    expect(info.label.length).toBeGreaterThan(0);
  });
  it('recognises a store code', () => expect(classifyCode(generateStoreCode()).kind).toBe('store'));
});
