export function formatDateTime(iso: string, locale = 'en'): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}
export function formatDate(iso: string, locale = 'en'): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(d);
}
export const isoDay = (d: Date): string => d.toISOString().slice(0, 10);
export function newId(): string { return crypto.randomUUID(); }
