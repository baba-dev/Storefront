import { beforeEach, describe, expect, it } from 'vitest';
import { demoApi, demoControls } from './service';
import { DEMO_IDS } from './seed';
import { isoDay, addDays } from '../../lib/format';

const range = { storeId: DEMO_IDS.storeMain, from: isoDay(addDays(new Date(), -29)), to: isoDay(new Date()) };

describe('demo reports are internally consistent', () => {
  beforeEach(() => { demoControls.reset(); demoControls.setRole('owner'); });

  it('has a month of sample sales to report on', async () => {
    const s = await demoApi.reportSummary(range);
    expect(s.orderCount).toBeGreaterThan(100);
    expect(s.byDay.length).toBeGreaterThan(20);
    expect(s.byDay.reduce((a, d) => a + (d.orderCount ?? 0), 0)).toBe(s.orderCount);
  });

  it('category net revenue adds up to the summary net revenue excluding tax', async () => {
    const [s, cats] = await Promise.all([demoApi.reportSummary(range), demoApi.reportCategories(range)]);
    const sum = cats.reduce((a, c) => a + c.netRevenueExclTaxMinor, 0);
    expect(Math.abs(sum - (s.netRevenueExclTaxMinor ?? 0))).toBeLessThanOrEqual(cats.length * 2);
    expect(cats.reduce((a, c) => a + c.shareBps, 0)).toBeGreaterThan(9990);
  });

  it('tax collected by rate equals the tax on the summary', async () => {
    const [s, tax] = await Promise.all([demoApi.reportSummary(range), demoApi.reportTaxes(range)]);
    expect(tax.totalNetTaxMinor).toBe(tax.totalTaxMinor - tax.totalRefundedTaxMinor);
    expect(Math.abs(tax.totalTaxMinor - s.taxMinor)).toBeLessThanOrEqual(s.orderCount);
  });

  it('customer sales plus walk-in sales cover every order', async () => {
    const [s, c] = await Promise.all([demoApi.reportSummary(range), demoApi.reportCustomers(range)]);
    expect(c.rows.reduce((a, r) => a + r.orderCount, 0) + c.walkIn.orderCount).toBe(s.orderCount);
  });

  it('cash-up variance is counted minus expected and totals agree', async () => {
    const r = await demoApi.reportCashUp(range);
    for (const x of r.sessions) if (x.varianceMinor !== null) expect(x.varianceMinor).toBe((x.countedCashMinor ?? 0) - (x.expectedCashMinor ?? 0));
    expect(r.shortMinor + r.overMinor).toBe(r.netVarianceMinor);
    expect(r.exactCount).toBeLessThanOrEqual(r.sessionCount);
  });

  it('stock health buckets match the rows and never-sold items show as not selling', async () => {
    const h = await demoApi.reportStockHealth({ storeId: DEMO_IDS.storeMain, days: 30 });
    const bad = h.rows.filter((r) => r.status !== 'healthy').length;
    expect(bad).toBe(h.out.items + h.low.items + h.dead.items);
    expect(h.rows.some((r) => r.productName === 'Desk lamp' && r.status === 'dead')).toBe(true);
  });

  it('order filters narrow results and paging walks the full list without repeats', async () => {
    const all = await demoApi.listOrders({ ...range });
    const cash = await demoApi.listOrders({ ...range, method: 'cash' });
    expect(cash.length).toBeGreaterThan(0);
    expect(cash.length).toBeLessThan(all.length);
    const big = await demoApi.listOrders({ ...range, minMinor: 200000 });
    expect(big.every((o) => o.totalMinor >= 200000)).toBe(true);
    const ids = new Set<string>(); let cursor: string | null | undefined;
    do { const page = await demoApi.listOrdersPage({ ...range, cursor: cursor ?? undefined, limit: 40 }); page.rows.forEach((o) => ids.add(o.id)); cursor = page.cursor; } while (cursor);
    expect(ids.size).toBe(all.length);
  });

  it('saved views upsert by name and schedules validate input', async () => {
    const a = await demoApi.saveView({ scope: 'orders', name: 'Cash', filters: { method: 'cash' } });
    const b = await demoApi.saveView({ scope: 'orders', name: 'cash', filters: { method: 'external_card' } });
    expect(b.id).toBe(a.id);
    expect((await demoApi.listSavedViews('orders')).length).toBe(1);
    await expect(demoApi.createReportSchedule({ recipientEmail: 'nope', frequency: 'daily', sendHour: 7 })).rejects.toThrow();
    const s = await demoApi.createReportSchedule({ recipientEmail: 'A@B.test', frequency: 'weekly', weekday: 1, sendHour: 7 });
    expect(s.recipientEmail).toBe('a@b.test');
    await demoApi.deleteReportSchedule(s.id);
    expect(await demoApi.listReportSchedules()).toHaveLength(0);
  });
});
