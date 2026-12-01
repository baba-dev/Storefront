import { describe, expect, it } from 'vitest';
import {
  CODE128_PATTERNS,
  computeGs1CheckDigit,
  encodeBarcode,
  expandBarcodeLookupCandidates,
  generateInternalEan13,
  isValidEan13,
  isValidEan8,
  isValidUpcA,
  normalizeImportedBarcode,
  padToEan13,
} from './barcode';

describe('GS1 & Code-128 barcode engine', () => {
  it('validates and computes GS1 check digits for EAN-13, UPC-A and EAN-8', () => {
    expect(computeGs1CheckDigit('400638133393')).toBe('1');
    expect(isValidEan13('4006381333931')).toBe(true);
    expect(isValidEan13('4006381333932')).toBe(false);

    expect(isValidUpcA('036000291452')).toBe(true);
    expect(isValidEan8('96385074')).toBe(true);
  });

  it('zero-pads numeric values < 13 digits cleanly to valid EAN-13', () => {
    // Valid 12-digit UPC-A left-padded with 0 has identical GS1 check digit
    const upc = padToEan13('036000291452');
    expect(upc).toEqual({ ean13: '0036000291452', checkDigitAppended: false });

    // Stripped leading zero from EAN-13 0006381333939 -> check digit for 000638133393
    const validShort = computeGs1CheckDigit('000000012345');
    const recovered = padToEan13('12345' + validShort);
    expect(recovered).toEqual({ ean13: '000000012345' + validShort, checkDigitAppended: false });

    // Short internal numeric sequence appends check digit after 0-padding to 12
    const seq = padToEan13('42');
    expect(seq.ean13).toBe('000000000042' + computeGs1CheckDigit('000000000042'));
    expect(seq.checkDigitAppended).toBe(true);
    expect(isValidEan13(seq.ean13)).toBe(true);
  });

  it('generates collision-free 20x internal GS1 EAN-13 codes', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      const code = generateInternalEan13(seen);
      expect(code.startsWith('20')).toBe(true);
      expect(code).toHaveLength(13);
      expect(isValidEan13(code)).toBe(true);
      seen.add(code);
    }
  });

  it('blocks Excel scientific notation and recovers zero-padded barcodes during import', () => {
    const sci = normalizeImportedBarcode('8.90123E+12');
    expect(sci.barcode).toBeNull();
    expect(sci.error).toMatch(/scientific notation/i);

    const errCell = normalizeImportedBarcode('#N/A');
    expect(errCell.error).toMatch(/spreadsheet error/i);

    const upcPadded = normalizeImportedBarcode('36000291452', { padNumericToEan13: true });
    expect(upcPadded.barcode).toBe('0036000291452');
    expect(upcPadded.detectedFormat).toBe('ean13');
    expect(upcPadded.recoveredLeadingZero).toBe(true);

    const paddedSeq = normalizeImportedBarcode('42', { padNumericToEan13: true });
    expect(paddedSeq.barcode).toBe('000000000042' + computeGs1CheckDigit('000000000042'));
    expect(isValidEan13(paddedSeq.barcode!)).toBe(true);
  });

  it('has mathematically valid ISO/IEC 15417 Code-128 patterns with zero duplicates', () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
    for (let i = 0; i < 106; i += 1) {
      const sum = CODE128_PATTERNS[i]!.split('').reduce((acc, d) => acc + Number(d), 0);
      expect(sum).toBe(11);
    }
    const stopSum = CODE128_PATTERNS[106]!.split('').reduce((acc, d) => acc + Number(d), 0);
    expect(stopSum).toBe(13);
  });

  it('encodes exact EAN-13 (95 modules), EAN-8 (67 modules), and Code-128 Auto bitstrings', () => {
    const ean13 = encodeBarcode('4006381333931', 'ean13');
    expect(ean13.format).toBe('ean13');
    expect(ean13.modules).toHaveLength(95);
    expect(ean13.modules.startsWith('101')).toBe(true);
    expect(ean13.modules.slice(45, 50)).toBe('01010');
    expect(ean13.modules.endsWith('101')).toBe(true);

    // Numeric < 13 defaults to padded EAN-13
    const shortEan13 = encodeBarcode('42', 'ean13');
    expect(shortEan13.format).toBe('ean13');
    expect(shortEan13.zeroPadded).toBe(true);
    expect(shortEan13.value).toHaveLength(13);
    expect(shortEan13.modules).toHaveLength(95);

    const ean8 = encodeBarcode('96385074', 'ean8');
    expect(ean8.format).toBe('ean8');
    expect(ean8.modules).toHaveLength(67);

    // Alphanumeric falls back gracefully to Code-128
    const sku = encodeBarcode('COF-ARB-250', 'ean13');
    expect(sku.format).toBe('code128');
    expect(sku.fallbackReason).toBeTruthy();
    expect(sku.modules.startsWith('11010010000')).toBe(true); // Start B (104: 211214)
    expect(sku.modules.endsWith('1100011101011')).toBe(true); // Stop (106: 2331112)
  });

  it('expands UPC-A, leading-zero EAN-13 and short numeric lookup candidates cleanly', () => {
    expect(expandBarcodeLookupCandidates('036000291452')).toContain('0036000291452');
    expect(expandBarcodeLookupCandidates('0036000291452')).toContain('036000291452');
    const padded = padToEan13('42').ean13;
    expect(expandBarcodeLookupCandidates('42')).toContain(padded);
    expect(expandBarcodeLookupCandidates(padded)).toContain('42');
    expect(expandBarcodeLookupCandidates('SKU-ABC')).toEqual(['SKU-ABC']);
  });
});
