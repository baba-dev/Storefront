import { downloadCsv, toCsv } from './csv';
import { minorDigits } from './money';

type Cell = string | number | null | undefined;

/** Money in a CSV is written in major units ("1234.50") so it opens correctly in a spreadsheet and sums without conversion. */
export const majorAmount = (minor: number | null | undefined, currency: string, locale = 'en'): string => {
  if (minor === null || minor === undefined) return '';
  const digits = minorDigits(currency, locale);
  return (minor / 10 ** digits).toFixed(digits);
};
export const percent = (bps: number | null | undefined): string => (bps === null || bps === undefined ? '' : (bps / 100).toFixed(2));

/** One tidy file per report: a title block, the period, then a header row and the data. */
export function exportTable(opts: { filename: string; title: string; period?: string; header: string[]; rows: Cell[][]; footer?: Cell[] }): void {
  const lines: Cell[][] = [[opts.title]];
  if (opts.period) lines.push(['Period', opts.period]);
  lines.push([]);
  const body = toCsv(opts.header, opts.footer ? [...opts.rows, opts.footer] : opts.rows);
  const head = lines.map((l) => l.map((c) => (c === null || c === undefined ? '' : /[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(',')).join('\r\n');
  downloadCsv(opts.filename, `${head}\r\n${body}`);
}
