/**
 * Zero-dependency GS1 & ISO/IEC barcode validation, internal EAN-13 generation,
 * and vector bit-pattern encoding for retail labels and import validation.
 */

export type BarcodeSymbology = 'auto' | 'ean13' | 'upca' | 'ean8' | 'code128';

export type EncodedBarcode = {
  format: 'ean13' | 'upca' | 'ean8' | 'code128';
  /** Normalized scannable payload encoded into bars (e.g. zero-padded 13-digit EAN-13). */
  value: string;
  /** Bitstring where '1' = dark bar and '0' = light space (without outer quiet zones). */
  modules: string;
  /** Module indices rendered taller as GS1 guard/addendum bars (for EAN/UPC symbologies). */
  guardIndices: Set<number>;
  /** True when short numeric input was zero-padded to satisfy EAN-13 formatting. */
  zeroPadded?: boolean;
  /** True if EAN-13 was requested for alphanumeric/invalid-checksum input and fell back to Code-128 for scannability. */
  fallbackReason?: string;
};

export type NormalizedBarcodeResult = {
  barcode: string | null;
  detectedFormat?: 'ean13' | 'upca' | 'ean8' | 'code128';
  recoveredLeadingZero?: boolean;
  warning?: string;
  error?: string;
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

/**
 * Zero-pads numeric barcode values shorter than 13 digits into valid GS1 EAN-13.
 * If padding left with zeros already forms a valid GS1 checksum (e.g. UPC-A or stripped leading zero EAN-13),
 * keeps the exact payload intact; otherwise zero-pads to 12 digits and appends the GS1 check digit.
 */
export function padToEan13(rawDigits: string): { ean13: string; checkDigitAppended: boolean } {
  const clean = rawDigits.trim();
  if (!/^\d{1,13}$/.test(clean)) {
    throw new Error('EAN-13 zero-padding requires 1 to 13 digits.');
  }
  if (clean.length === 13) {
    if (!isValidEan13(clean)) {
      throw new Error(`Invalid EAN-13 check digit on "${clean}".`);
    }
    return { ean13: clean, checkDigitAppended: false };
  }
  const leftPadded = clean.padStart(13, '0');
  if (isValidEan13(leftPadded)) {
    return { ean13: leftPadded, checkDigitAppended: false };
  }
  const base12 = clean.padStart(12, '0');
  return { ean13: base12 + computeGs1CheckDigit(base12), checkDigitAppended: true };
}

function randomDigit(): number {
  const c = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (c && typeof c.getRandomValues === 'function') {
    const buf = new Uint8Array(4);
    for (let k = 0; k < 8; k += 1) {
      c.getRandomValues(buf);
      for (const byte of buf) {
        if (byte < 250) return byte % 10;
      }
    }
  }
  return Math.floor(Math.random() * 10);
}

/**
 * Generates a valid GS1 in-store EAN-13 (`20` prefix + 10 cryptographically random digits + check digit).
 * Prefixes `200`-`299` are reserved by GS1 for restricted in-store retail use so they never clash with manufacturer GTINs.
 */
export function generateInternalEan13(existingBarcodes?: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 128; attempt += 1) {
    let body = '20';
    for (let i = 0; i < 10; i += 1) {
      body += String(randomDigit());
    }
    const candidate = body + computeGs1CheckDigit(body);
    if (!existingBarcodes?.has(candidate)) return candidate;
  }
  throw new Error('Could not allocate a unique internal EAN-13 barcode.');
}

/** Detects corrupted spreadsheet exports or unsafe control characters in raw barcode values. */
export function validateRawBarcodeString(trimmed: string): string | null {
  if (/^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(trimmed)) {
    return `Barcode "${trimmed}" was formatted as Excel scientific notation. Reformat the column as Text and re-export.`;
  }
  if (/^#(?:N\/A|(?:VALUE|REF|NAME|NUM|DIV\/0|NULL|SPILL)!)$/i.test(trimmed)) {
    return `Barcode contains spreadsheet error "${trimmed}".`;
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    return 'Barcode cannot contain control characters, tabs, or line breaks.';
  }
  if (trimmed.length > 80) {
    return 'Barcode exceeds maximum length of 80 characters.';
  }
  return null;
}

/** Normalizes and validates an imported spreadsheet/scanner barcode string without silent Excel corruption. */
export function normalizeImportedBarcode(
  raw: string,
  opts: { padNumericToEan13?: boolean } = {},
): NormalizedBarcodeResult {
  const trimmed = raw.trim();
  if (!trimmed) return { barcode: null };
  const bad = validateRawBarcodeString(trimmed);
  if (bad) return { barcode: null, error: bad };

  if (/^\d+$/.test(trimmed)) {
    if (trimmed.length === 13) {
      if (isValidEan13(trimmed)) return { barcode: trimmed, detectedFormat: 'ean13' };
      return {
        barcode: trimmed,
        detectedFormat: 'code128',
        warning: `EAN-13 check digit mismatch (expected ${computeGs1CheckDigit(trimmed.slice(0, 12))}); labels will use Code-128 fallback.`,
      };
    }
    if (trimmed.length === 12) {
      if (isValidUpcA(trimmed)) {
        if (opts.padNumericToEan13) {
          return { barcode: '0' + trimmed, detectedFormat: 'ean13', recoveredLeadingZero: true };
        }
        return { barcode: trimmed, detectedFormat: 'upca' };
      }
      if (isValidEan13('0' + trimmed)) {
        return {
          barcode: '0' + trimmed,
          detectedFormat: 'ean13',
          recoveredLeadingZero: true,
          warning: 'Added missing leading "0" to complete valid EAN-13.',
        };
      }
      if (opts.padNumericToEan13) {
        const padded = padToEan13(trimmed);
        return {
          barcode: padded.ean13,
          detectedFormat: 'ean13',
          recoveredLeadingZero: !padded.checkDigitAppended,
          warning: padded.checkDigitAppended ? `Padded 12-digit code to valid EAN-13 (${padded.ean13}).` : undefined,
        };
      }
      return {
        barcode: trimmed,
        detectedFormat: 'code128',
        warning: `12-digit barcode check digit mismatch (expected ${computeGs1CheckDigit(trimmed.slice(0, 11))} for UPC-A).`,
      };
    }
    if (trimmed.length === 8 && isValidEan8(trimmed) && !opts.padNumericToEan13) {
      return { barcode: trimmed, detectedFormat: 'ean8' };
    }
    if (trimmed.length < 13) {
      const zeroRecovered = trimmed.padStart(13, '0');
      if (isValidEan13(zeroRecovered)) {
        return {
          barcode: zeroRecovered,
          detectedFormat: 'ean13',
          recoveredLeadingZero: true,
          warning: `Zero-padded barcode to valid EAN-13 (${zeroRecovered}).`,
        };
      }
      if (opts.padNumericToEan13) {
        const padded = padToEan13(trimmed);
        return {
          barcode: padded.ean13,
          detectedFormat: 'ean13',
          recoveredLeadingZero: true,
          warning: `Zero-padded "${trimmed}" to valid EAN-13 (${padded.ean13}).`,
        };
      }
      return { barcode: trimmed, detectedFormat: 'code128' };
    }
  }

  return { barcode: trimmed, detectedFormat: 'code128' };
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

/** Encodes a barcode string into exact ISO bar/space modules. Defaults to EAN-13 with `< 13`-digit zero-padding. */
export function encodeBarcode(
  rawValue: string,
  preferredFormat: BarcodeSymbology = 'ean13',
): EncodedBarcode {
  const clean = rawValue.trim();
  if (!clean) throw new Error('Barcode cannot be empty.');

  if (preferredFormat === 'code128') {
    return { format: 'code128', value: clean, modules: encodeCode128Auto(clean), guardIndices: new Set() };
  }

  if (preferredFormat === 'upca') {
    if (/^\d{11,12}$/.test(clean)) {
      const val12 = clean.length === 11 ? clean + computeGs1CheckDigit(clean) : clean;
      if (isValidUpcA(val12)) {
        const res = encodeEan13Bits('0' + val12);
        return { format: 'upca', value: val12, ...res, zeroPadded: clean.length < 12 };
      }
    }
    return {
      format: 'code128',
      value: clean,
      modules: encodeCode128Auto(clean),
      guardIndices: new Set(),
      fallbackReason: 'Value is not a valid 12-digit UPC-A; rendered as Code-128.',
    };
  }

  if (preferredFormat === 'ean8') {
    if (/^\d{7,8}$/.test(clean)) {
      const val8 = clean.length === 7 ? clean + computeGs1CheckDigit(clean) : clean;
      if (isValidEan8(val8)) {
        return { format: 'ean8', value: val8, ...encodeEan8Bits(val8), zeroPadded: clean.length < 8 };
      }
    }
    return {
      format: 'code128',
      value: clean,
      modules: encodeCode128Auto(clean),
      guardIndices: new Set(),
      fallbackReason: 'Value is not a valid 8-digit EAN-8; rendered as Code-128.',
    };
  }

  if (preferredFormat === 'auto') {
    if (/^\d{13}$/.test(clean) && isValidEan13(clean)) {
      return { format: 'ean13', value: clean, ...encodeEan13Bits(clean) };
    }
    if (/^\d{12}$/.test(clean) && isValidUpcA(clean)) {
      return { format: 'upca', value: clean, ...encodeEan13Bits('0' + clean) };
    }
    if (/^\d{8}$/.test(clean) && isValidEan8(clean)) {
      return { format: 'ean8', value: clean, ...encodeEan8Bits(clean) };
    }
    if (/^\d{1,12}$/.test(clean)) {
      const zeroRecovered = clean.padStart(13, '0');
      if (isValidEan13(zeroRecovered)) {
        return { format: 'ean13', value: zeroRecovered, ...encodeEan13Bits(zeroRecovered), zeroPadded: true };
      }
    }
    return { format: 'code128', value: clean, modules: encodeCode128Auto(clean), guardIndices: new Set() };
  }

  // Default format = 'ean13' with 0-padding for numeric values shorter than 13 digits
  if (/^\d{1,13}$/.test(clean)) {
    if (clean.length === 13) {
      if (isValidEan13(clean)) {
        return { format: 'ean13', value: clean, ...encodeEan13Bits(clean) };
      }
      return {
        format: 'code128',
        value: clean,
        modules: encodeCode128Auto(clean),
        guardIndices: new Set(),
        fallbackReason: 'Invalid EAN-13 check digit; rendered as Code-128.',
      };
    }
    const leftPadded = clean.padStart(13, '0');
    if (isValidEan13(leftPadded)) {
      return { format: 'ean13', value: leftPadded, ...encodeEan13Bits(leftPadded), zeroPadded: true };
    }
    const padded = padToEan13(clean);
    return {
      format: 'ean13',
      value: padded.ean13,
      ...encodeEan13Bits(padded.ean13),
      zeroPadded: true,
    };
  }

  return {
    format: 'code128',
    value: clean,
    modules: encodeCode128Auto(clean),
    guardIndices: new Set(),
    fallbackReason: 'Alphanumeric SKU/code rendered as Code-128.',
  };
}

/**
 * Expands a scanned barcode or code query to include equivalent GS1 representations:
 * - 12-digit UPC-A <-> '0' + 12-digit EAN-13
 * - <13-digit numeric <-> zero-padded 13-digit EAN-13 (and reverse unpadded match for valid zero-prefixed EAN-13s)
 */
export function expandBarcodeLookupCandidates(rawCode: string): string[] {
  const clean = rawCode.trim();
  if (!clean) return [];
  const out = new Set<string>([clean]);
  if (/^\d{12}$/.test(clean) && isValidUpcA(clean)) {
    out.add('0' + clean);
  }
  if (/^0\d{12}$/.test(clean) && isValidEan13(clean)) {
    out.add(clean.slice(1));
  }
  if (/^\d{1,12}$/.test(clean)) {
    try {
      out.add(padToEan13(clean).ean13);
    } catch {
      // Ignore unexpected overflow
    }
  }
  if (/^0{2,}\d+$/.test(clean) && clean.length === 13 && isValidEan13(clean)) {
    const trimmed = clean.slice(0, 12).replace(/^0+/, '');
    if (trimmed) out.add(trimmed);
  }
  return [...out];
}
