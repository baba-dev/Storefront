import { useMemo, type ReactNode } from 'react';
import { InfoTip } from '@storefront/ui';
import { minorDigits } from '../../../lib/money';
import { describePeriod, type Period } from '../../../lib/period';

/** What every report tab needs to know about the chosen store and period. */
export type ReportCtx = {
  storeId: string; storeName: string; period: Period; prev: Period | null; compare: boolean; currency: string; locale: string;
};

export function TabHead({ title, help, description, actions }: { title: string; help?: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="tab-head">
      <div><h2>{title}{help ? <InfoTip label={title}>{help}</InfoTip> : null}</h2>{description ? <p>{description}</p> : null}</div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

export const periodText = (ctx: ReportCtx) => `${describePeriod(ctx.period, ctx.locale)}${ctx.storeName ? ` · ${ctx.storeName}` : ''}`;
export const prevText = (ctx: ReportCtx) => (ctx.prev ? describePeriod(ctx.prev, ctx.locale) : '');

/** Short axis labels such as "12K" so the chart stays readable in any currency. */
export function useAxisFormat(currency: string, locale: string) {
  return useMemo(() => {
    const digits = minorDigits(currency, locale);
    const f = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
    return (minor: number) => f.format(minor / 10 ** digits);
  }, [currency, locale]);
}

export const pct = (bps: number | null | undefined) => (bps === null || bps === undefined ? '—' : `${(bps / 100).toFixed(1)}%`);
export const shortDay = (day: string, locale = 'en') => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(`${day}T12:00:00`));

/** Every calendar day in an inclusive range, so days with no sales still appear as zero instead of being skipped. */
export function eachDay(p: Period): string[] {
  const out: string[] = [];
  const d = new Date(`${p.from}T12:00:00`), end = new Date(`${p.to}T12:00:00`);
  for (let i = 0; d <= end && i < 400; i += 1) { out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`); d.setDate(d.getDate() + 1); }
  return out;
}
