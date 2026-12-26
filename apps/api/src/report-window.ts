// Pure scheduling maths for emailed reports. Import-free so it runs under `node --test` and inside the Worker unchanged.

export function tzOffsetSeconds(timeZone: string, at = new Date()): number {
  try {
    const utc = new Date(at.toLocaleString('en-US', { timeZone: 'UTC' }));
    const local = new Date(at.toLocaleString('en-US', { timeZone }));
    return Math.round((local.getTime() - utc.getTime()) / 1000);
  } catch {
    return 0;
  }
}

/** Local-time calendar helpers: shift a UTC instant by the store offset, work in UTC fields, shift back. */
const dayStart = (localMs: number) => Math.floor(localMs / 86400000) * 86400000;

/**
 * The reporting window that is due at `nowSec`, or null if none. Daily covers yesterday, weekly the seven days before
 * today (sent on the chosen weekday), monthly the previous calendar month (sent on the 1st). Boundaries are store-local.
 */
export function dueWindow(s: { frequency: 'daily' | 'weekly' | 'monthly'; weekday: number | null; sendHour: number }, nowSec: number, offsetSec: number): { from: number; to: number; label: string } | null {
  const local = new Date((nowSec + offsetSec) * 1000);
  if (local.getUTCHours() < s.sendHour) return null;
  const today = dayStart(local.getTime());
  const toSec = (localMs: number) => localMs / 1000 - offsetSec;
  const iso = (localMs: number) => new Date(localMs).toISOString().slice(0, 10);
  if (s.frequency === 'daily') return { from: toSec(today - 86400000), to: toSec(today), label: iso(today - 86400000) };
  if (s.frequency === 'weekly') {
    if (local.getUTCDay() !== (s.weekday ?? 1)) return null;
    return { from: toSec(today - 7 * 86400000), to: toSec(today), label: `${iso(today - 7 * 86400000)} to ${iso(today - 86400000)}` };
  }
  if (local.getUTCDate() !== 1) return null;
  const first = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1);
  return { from: toSec(first), to: toSec(today), label: new Date(first).toISOString().slice(0, 7) };
}

