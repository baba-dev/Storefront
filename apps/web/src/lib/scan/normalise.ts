export type NormaliseResult = { ok: true; code: string } | { ok: false; reason: 'empty' | 'too-long' | 'non-ascii' };

/** Strips scanner noise (control characters, a leading AIM identifier like `]E0`) and trims. Never alters digits. */
export function normaliseScan(raw: string): NormaliseResult {
  // eslint-disable-next-line no-control-regex
  let code = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  code = code.replace(/^\][A-Za-z][0-9A-Za-z]/, '').trim();
  if (!code) return { ok: false, reason: 'empty' };
  if (code.length > 80) return { ok: false, reason: 'too-long' };
  if (!/^[\x20-\x7e]+$/.test(code)) return { ok: false, reason: 'non-ascii' };
  return { ok: true, code };
}
