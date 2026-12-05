/** Retail barcode encoding. Never silently alter the catalog identifier. */

export type BarcodeSymbology = 'auto' | 'ean13' | 'upca' | 'ean8' | 'code128';

export type EncodedBarcode = {
  format: 'ean13' | 'upca' | 'ean8' | 'code128';
  /** Normalized scannable payload encoded into bars (exact catalog identifier). */
  value: string;
  /** Bitstring where '1' = dark bar and '0' = light space (without outer quiet zones). */
  modules: string;
  /** Module indices rendered taller as GS1 guard/addendum bars (for EAN/UPC symbologies). */
  guardIndices: Set<number>;
};

const L_CODES = [
  '0001101', // 0
  '0011001', // 1
  '0010011', // 2
  '0111101', // 3
  '0100011', // 4
  '0110001', // 5
  '0101111', // 6
  '0111011', // 7
  '0110111', // 8
  '0001011', // 9
] as const;

const invertBits = (bits: string): string =>
  bits.split('').map((b) => (b === '1' ? '0' : '1')).join('');

const reverseBits = (bits: string): string => bits.split('').reverse().join('');

const R_CODES = L_CODES.map(invertBits);
const G_CODES = R_CODES.map(reverseBits);

const EAN13_PARITY = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
] as const;

/** ISO/IEC 15417 bar/space width patterns for Code 128 symbols 0..106. */
export const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
] as const;

const widthsToBits = (widths: string): string => {
  let out = '';
  for (let i = 0; i < widths.length; i += 1) {
    const bit = i % 2 === 0 ? '1' : '0';
    out += bit.repeat(Number(widths[i]!));
  }
  return out;
};

/** Computes the GS1 Modulo-10 check digit for EAN-8 (7 digits), UPC-A (11 digits), or EAN-13 (12 digits). */
export function computeGs1CheckDigit(digitsWithoutCheck: string): string {
  if (!/^\d+$/.test(digitsWithoutCheck)) {
    throw new Error('GS1 check digit requires digits only.');
  }
  let sum = 0;
  for (let i = digitsWithoutCheck.length - 1, pos = 1; i >= 0; i -= 1, pos += 1) {
    const d = Number(digitsWithoutCheck[i]!);
    sum += pos % 2 === 1 ? d * 3 : d;
  }
  return String((10 - (sum % 10)) % 10);
}

export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && computeGs1CheckDigit(code.slice(0, 12)) === code[12];
}

export function isValidUpcA(code: string): boolean {
  return /^\d{12}$/.test(code) && computeGs1CheckDigit(code.slice(0, 11)) === code[11];
}

export function isValidEan8(code: string): boolean {
  return /^\d{8}$/.test(code) && computeGs1CheckDigit(code.slice(0, 7)) === code[7];
}

function encodeEan13Bits(code13: string): { modules: string; guardIndices: Set<number> } {
  const first = Number(code13[0]!);
  const parity = EAN13_PARITY[first]!;
  let modules = '101'; // Left guard 0..2
  for (let i = 0; i < 6; i += 1) {
    const d = Number(code13[1 + i]!);
    modules += parity[i] === 'L' ? L_CODES[d]! : G_CODES[d]!;
  }
  modules += '01010'; // Center guard 45..49
  for (let i = 0; i < 6; i += 1) {
    const d = Number(code13[7 + i]!);
    modules += R_CODES[d]!;
  }
  modules += '101'; // Right guard 92..94
  return {
    modules,
    guardIndices: new Set([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]),
  };
}

function encodeEan8Bits(code8: string): { modules: string; guardIndices: Set<number> } {
  let modules = '101'; // 0..2
  for (let i = 0; i < 4; i += 1) modules += L_CODES[Number(code8[i]!)]!;
  modules += '01010'; // 31..35
  for (let i = 4; i < 8; i += 1) modules += R_CODES[Number(code8[i]!)]!;
  modules += '101'; // 64..66
  return {
    modules,
    guardIndices: new Set([0, 1, 2, 31, 32, 33, 34, 35, 64, 65, 66]),
  };
}

function encodeCode128Auto(value: string): string {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 32 || code > 126) {
      throw new Error(`Code 128 supports printable ASCII characters only (invalid char at position ${i + 1}).`);
    }
  }
  if (!value.length) throw new Error('Barcode value cannot be empty.');

  const codes: number[] = [];
  let i = 0;
  const countDigits = (pos: number) => {
    let n = 0;
    while (pos + n < value.length && value[pos + n]! >= '0' && value[pos + n]! <= '9') n += 1;
    return n;
  };

  let inCodeC = countDigits(0) >= 4;
  codes.push(inCodeC ? 105 : 104); // Start C or Start B

  while (i < value.length) {
    if (inCodeC) {
      if (countDigits(i) >= 2) {
        codes.push(Number(value.slice(i, i + 2)));
        i += 2;
      } else {
        codes.push(100); // Switch to Code B
        inCodeC = false;
      }
    } else {
      const digitsAhead = countDigits(i);
      const exactRestEvenDigits = digitsAhead === value.length - i && digitsAhead >= 4 && digitsAhead % 2 === 0;
      if (digitsAhead >= 6 || exactRestEvenDigits) {
        codes.push(99); // Switch to Code C
        inCodeC = true;
      } else {
        codes.push(value.charCodeAt(i) - 32);
        i += 1;
      }
    }
  }

  let checksum = codes[0]!;
  for (let pos = 1; pos < codes.length; pos += 1) {
    checksum += pos * codes[pos]!;
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop

  return codes.map((c) => widthsToBits(CODE128_PATTERNS[c]!)).join('');
}


/** Retail codes are deliberately limited to printable ASCII and 80 characters. */
export function encodeBarcode(value: string, preferred: BarcodeSymbology = 'auto'): EncodedBarcode {
  if (!/^[\x20-\x7e]{1,80}$/.test(value) || value !== value.trim()) {
    throw new Error('Use 1–80 printable ASCII characters without surrounding whitespace.');
  }
  const format = preferred === 'auto'
    ? isValidEan13(value) ? 'ean13' : isValidUpcA(value) ? 'upca' : isValidEan8(value) ? 'ean8' : 'code128'
    : preferred;
  if (format === 'ean13' && isValidEan13(value)) return { format, value, ...encodeEan13Bits(value) };
  if (format === 'upca' && isValidUpcA(value)) return { format, value, ...encodeEan13Bits('0' + value) };
  if (format === 'ean8' && isValidEan8(value)) return { format, value, ...encodeEan8Bits(value) };
  if (format === 'code128') return { format, value, modules: encodeCode128Auto(value), guardIndices: new Set() };
  throw new Error('The stored barcode does not satisfy the selected symbology or check digit. Use Auto or Code 128 for an internal identifier.');
}

/** Restricted-circulation, merchant-local identifier, NOT an assigned GS1 GTIN.
 * Uniqueness is enforced by the database, not by the generator.
 */
export function generateInternalEan13(): string {
  const random = (globalThis as { crypto?: { getRandomValues(bytes: Uint8Array): Uint8Array } }).crypto;
  if (!random) throw new Error('Secure random source unavailable.');
  let body = '20';
  while (body.length < 12) {
    for (const byte of random.getRandomValues(new Uint8Array(16))) {
      if (byte < 250 && body.length < 12) body += String(byte % 10);
    }
  }
  return body + computeGs1CheckDigit(body);
}

/** Minimum horizontal quiet zones, in modules. */
export function barcodeQuietZones(format: EncodedBarcode['format']): [number, number] {
  return format === 'ean13' ? [11, 7] : format === 'upca' ? [9, 9] : format === 'ean8' ? [7, 7] : [10, 10];
}

/** Same normalization as D1: ASCII case and UPC-A/zero-prefixed EAN-13 equivalence only. */
export function scanCodeKey(value:string):string {
 const code=value.replace(/^ +| +$/g,'').replace(/[A-Z]/g,c=>c.toLowerCase());
 return /^0[0-9]{12}$/.test(code)?code.slice(1):code;
}
