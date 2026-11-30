export function formatDateTime(iso: string, locale = 'en'): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}
export function formatDate(iso: string, locale = 'en'): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(d);
}
/** Local calendar day as YYYY-MM-DD (what a merchant means by "today"). */
export const isoDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (d: Date, n: number): Date => { const c = new Date(d); c.setDate(c.getDate() + n); return c; };
export function newId(): string { return crypto.randomUUID(); }
