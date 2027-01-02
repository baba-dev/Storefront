import { describe, expect, it, vi } from 'vitest';
import { resolveScan } from './resolve';

type Item = { id: string };
const index = (m: Record<string, Item[]>) => new Map(Object.entries(m)) as ReadonlyMap<string, readonly Item[]>;

describe('resolveScan', () => {
  it('finds a single local hit without asking the server', async () => {
    const lookup = vi.fn();
    expect(await resolveScan('4006381333931', { index: index({ '4006381333931': [{ id: 'a' }] }), online: true, lookup })).toEqual({ kind: 'found', item: { id: 'a' }, via: 'local' });
    expect(lookup).not.toHaveBeenCalled();
  });
  it('treats UPC-A and zero-prefixed EAN-13 as the same local key', async () => {
    const r = await resolveScan('0036000291452', { index: index({ '036000291452': [{ id: 'u' }] }), online: false, lookup: vi.fn() });
    expect(r).toMatchObject({ kind: 'found', via: 'local' });
  });
  it('never guesses between two local hits', async () => {
    expect((await resolveScan('x1234', { index: index({ x1234: [{ id: 'a' }, { id: 'b' }] }), online: true, lookup: vi.fn() })).kind).toBe('ambiguous');
  });
  it('offline miss reports unknown+offline and never calls the server', async () => {
    const lookup = vi.fn();
    expect(await resolveScan('99999', { index: index({}), online: false, lookup })).toEqual({ kind: 'unknown', offline: true });
    expect(lookup).not.toHaveBeenCalled();
  });
  it('online miss uses the server and passes the store', async () => {
    const lookup = vi.fn().mockResolvedValue({ id: 's' });
    expect(await resolveScan('99999', { index: index({}), online: true, storeId: 'st1', lookup })).toEqual({ kind: 'found', item: { id: 's' }, via: 'server' });
    expect(lookup).toHaveBeenCalledWith('99999', 'st1');
  });
  it('server null is unknown, a throwing server is an error', async () => {
    expect(await resolveScan('99999', { index: index({}), online: true, lookup: vi.fn().mockResolvedValue(null) })).toEqual({ kind: 'unknown', offline: false });
    expect(await resolveScan('99999', { index: index({}), online: true, lookup: vi.fn().mockRejectedValue(new Error('x')) })).toEqual({ kind: 'error' });
  });
});
