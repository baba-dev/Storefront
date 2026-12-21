import { describe, expect, it } from 'vitest';
import { TEXT_LIMITS, clampAccent, contrastRatio, presetDefaults, resolveTemplate } from './template';

describe('resolveTemplate', () => {
  it('returns Simple defaults for null', () => {
    expect(resolveTemplate(null)).toEqual(presetDefaults('simple'));
  });
  it('falls back to Simple for malformed, unknown version or unknown preset', () => {
    const simple = presetDefaults('simple');
    expect(resolveTemplate('{bad json')).toEqual(simple);
    expect(resolveTemplate({ version: 2, preset: 'beautiful' })).toEqual(simple);
    expect(resolveTemplate({ version: 1, preset: 'nope' })).toEqual(simple);
    expect(resolveTemplate({ preset: 'beautiful' })).toEqual(simple);
  });
  it('parses a JSON string template', () => {
    expect(resolveTemplate(JSON.stringify({ version: 1, preset: 'detailed' })).preset).toBe('detailed');
  });
  it('carries legacy header and footer into texts', () => {
    const t = resolveTemplate(null, { header: 'Acme', footer: 'Thanks' });
    expect(t.texts).toEqual({ header: 'Acme', footer: 'Thanks', warrantyNotes: '', terms: '' });
  });
  it('keeps preset defaults for unspecified toggles', () => {
    const t = resolveTemplate({ version: 1, preset: 'beautiful', show: { qr: true } });
    expect(t.show.qr).toBe(true);
    expect(t.show.productImage).toBe(true);
    expect(t.show.signature).toBe(presetDefaults('beautiful').show.signature);
  });
  it('truncates over-long texts and blanks non-strings', () => {
    const t = resolveTemplate({ version: 1, preset: 'simple', texts: { header: 'x'.repeat(500), footer: 42, terms: 'y'.repeat(900) } });
    expect(t.texts.header).toHaveLength(TEXT_LIMITS.header);
    expect(t.texts.footer).toBe('');
    expect(t.texts.terms).toHaveLength(TEXT_LIMITS.terms);
  });
});

describe('accent', () => {
  it('clamps low-contrast accents', () => {
    expect(contrastRatio(clampAccent('#ffee00', '#B4532A'), '#ffffff')).toBeGreaterThanOrEqual(4.5);
  });
  it('rejects non-hex values with the fallback', () => {
    expect(clampAccent('red', '#B4532A')).toBe('#B4532A');
  });
  it('leaves a dark accent untouched', () => {
    expect(clampAccent('#1f4e5f', '#B4532A')).toBe('#1f4e5f');
  });
});

describe('presetDefaults', () => {
  it('Simple hides imagery; Beautiful shows it; Detailed is A4 with invoice sections', () => {
    expect(presetDefaults('simple').show.productImage).toBe(false);
    expect(presetDefaults('beautiful').show.productImage).toBe(true);
    expect(presetDefaults('beautiful').show.productDescription).toBe(true);
    const d = presetDefaults('detailed');
    expect([d.show.taxBreakdown, d.show.warranty, d.show.signature, d.defaultPaper]).toEqual([true, true, true, 'a4']);
  });
});
