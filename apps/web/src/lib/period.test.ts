import { describe, expect, it } from 'vitest';
import { daysIn, isValidPeriod, previousPeriod, resolvePeriod } from './period';

const NOW = new Date('2026-12-26T10:00:00');

describe('period maths', () => {
  it('resolves presets to inclusive local-day ranges', () => {
    expect(resolvePeriod('today', { from: '', to: '' }, NOW)).toEqual({ from: '2026-12-26', to: '2026-12-26' });
    expect(resolvePeriod('7d', { from: '', to: '' }, NOW)).toEqual({ from: '2026-12-20', to: '2026-12-26' });
    expect(resolvePeriod('30d', { from: '', to: '' }, NOW)).toEqual({ from: '2026-11-27', to: '2026-12-26' });
    expect(resolvePeriod('month', { from: '', to: '' }, NOW)).toEqual({ from: '2026-12-01', to: '2026-12-26' });
  });
  it('keeps a custom range as given', () => {
    expect(resolvePeriod('custom', { from: '2026-01-02', to: '2026-01-09' }, NOW)).toEqual({ from: '2026-01-02', to: '2026-01-09' });
  });
  it('counts days inclusively', () => {
    expect(daysIn({ from: '2026-12-20', to: '2026-12-26' })).toBe(7);
    expect(daysIn({ from: '2026-12-26', to: '2026-12-26' })).toBe(1);
  });
  it('the previous period has equal length and ends the day before', () => {
    expect(previousPeriod({ from: '2026-12-20', to: '2026-12-26' })).toEqual({ from: '2026-12-13', to: '2026-12-19' });
    expect(previousPeriod({ from: '2026-12-26', to: '2026-12-26' })).toEqual({ from: '2026-12-25', to: '2026-12-25' });
  });
  it('crosses month and year boundaries and daylight-saving changes', () => {
    expect(previousPeriod({ from: '2027-01-01', to: '2027-01-07' })).toEqual({ from: '2026-12-25', to: '2026-12-31' });
    expect(previousPeriod({ from: '2026-03-30', to: '2026-04-02' })).toEqual({ from: '2026-03-26', to: '2026-03-29' });
    expect(daysIn({ from: '2026-03-25', to: '2026-03-30' })).toBe(6);
  });
  it('validates ranges', () => {
    expect(isValidPeriod({ from: '2026-12-01', to: '2026-12-02' })).toBe(true);
    expect(isValidPeriod({ from: '2026-12-03', to: '2026-12-02' })).toBe(false);
    expect(isValidPeriod({ from: '', to: '2026-12-02' })).toBe(false);
  });
});
