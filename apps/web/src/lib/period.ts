import { addDays, isoDay } from './format';

export type PeriodPreset = 'today' | '7d' | '30d' | 'month' | 'custom';
export type Period = { from: string; to: string };

export const PERIOD_OPTIONS: { id: PeriodPreset; label: string }[] = [
  { id: 'today', label: 'Today' }, { id: '7d', label: '7 days' }, { id: '30d', label: '30 days' }, { id: 'month', label: 'This month' }, { id: 'custom', label: 'Custom' },
];

const parse = (day: string) => new Date(`${day}T12:00:00`);

/** The inclusive day range a preset stands for. "Custom" keeps whatever the caller already had. */
export function resolvePeriod(preset: PeriodPreset, custom: Period, now = new Date()): Period {
  const today = isoDay(now);
  switch (preset) {
    case 'today': return { from: today, to: today };
    case '7d': return { from: isoDay(addDays(now, -6)), to: today };
    case '30d': return { from: isoDay(addDays(now, -29)), to: today };
    case 'month': return { from: isoDay(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
    default: return custom;
  }
}

/** Number of calendar days in an inclusive range. */
export function daysIn(p: Period): number {
  return Math.max(1, Math.round((parse(p.to).getTime() - parse(p.from).getTime()) / 86_400_000) + 1);
}

/** The range of equal length that ends the day before `p` starts, which is what "vs previous period" compares with. */
export function previousPeriod(p: Period): Period {
  const n = daysIn(p);
  const from = parse(p.from);
  return { from: isoDay(addDays(from, -n)), to: isoDay(addDays(from, -1)) };
}

export const isValidPeriod = (p: Period): boolean => /^\d{4}-\d{2}-\d{2}$/.test(p.from) && /^\d{4}-\d{2}-\d{2}$/.test(p.to) && p.from <= p.to;

/** Short human label such as "12 Dec – 18 Dec" or "Today". */
export function describePeriod(p: Period, locale = 'en'): string {
  if (p.from === p.to) return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(parse(p.from));
  const f = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
  const y = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  return `${f.format(parse(p.from))} – ${y.format(parse(p.to))}`;
}
