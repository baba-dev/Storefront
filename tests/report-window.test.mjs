import test from 'node:test';
import assert from 'node:assert/strict';
import { dueWindow, tzOffsetSeconds } from '../apps/api/src/report-window.ts';

const utc = (iso) => Date.parse(iso) / 1000;
const MUSCAT = 4 * 3600; // UTC+4, no daylight saving

test('daily report waits for the send hour, then covers yesterday in store time', () => {
  const s = { frequency: 'daily', weekday: null, sendHour: 7 };
  assert.equal(dueWindow(s, utc('2026-12-26T02:30:00Z'), MUSCAT), null, '06:30 local is before 07:00');
  const w = dueWindow(s, utc('2026-12-26T03:00:00Z'), MUSCAT);
  assert.equal(w.label, '2026-12-25');
  assert.equal(w.from, utc('2026-12-24T20:00:00Z'), 'local midnight of the 25th is 20:00Z on the 24th');
  assert.equal(w.to, utc('2026-12-25T20:00:00Z'));
});

test('the same window is identical across every tick of the day, so last_period_end can dedupe it', () => {
  const s = { frequency: 'daily', weekday: null, sendHour: 7 };
  const a = dueWindow(s, utc('2026-12-26T03:00:00Z'), MUSCAT);
  const b = dueWindow(s, utc('2026-12-26T15:45:00Z'), MUSCAT);
  assert.deepEqual(a, b);
});

test('weekly report only fires on its weekday and covers the seven days before today', () => {
  const s = { frequency: 'weekly', weekday: 1, sendHour: 7 }; // Monday
  assert.equal(dueWindow(s, utc('2026-12-26T06:00:00Z'), 0), null, '2026-12-26 is a Saturday');
  const w = dueWindow(s, utc('2026-12-28T07:00:00Z'), 0);
  assert.equal(w.label, '2026-12-21 to 2026-12-27');
  assert.equal(w.to - w.from, 7 * 86400);
});

test('monthly report fires on the 1st and covers the previous calendar month', () => {
  const s = { frequency: 'monthly', weekday: null, sendHour: 8 };
  assert.equal(dueWindow(s, utc('2026-12-02T09:00:00Z'), 0), null);
  const w = dueWindow(s, utc('2027-01-01T08:00:00Z'), 0);
  assert.equal(w.label, '2026-12');
  assert.equal(w.from, utc('2026-12-01T00:00:00Z'));
  assert.equal(w.to, utc('2027-01-01T00:00:00Z'));
});

test('timezone offsets: known zones and a safe fallback for an invalid one', () => {
  assert.equal(tzOffsetSeconds('Asia/Muscat', new Date('2026-12-26T00:00:00Z')), MUSCAT);
  assert.equal(tzOffsetSeconds('Not/AZone'), 0);
});
