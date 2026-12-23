import { describe, expect, it, vi } from 'vitest';
import type { BulkBarcodeResult } from '../../api';
import { BULK_CHUNK, runBulkGenerate, summarise } from './bulk';

const ids = (n: number) => Array.from({ length: n }, (_, i) => 'v' + i);
const ok = async (batch: string[]): Promise<BulkBarcodeResult[]> => batch.map((variantId) => ({ variantId, status: 'generated', barcode: 'SF' + variantId }));

describe('runBulkGenerate', () => {
  it('sends chunks of 100 in order and reports progress up to the total', async () => {
    const sizes: number[] = []; const seen: number[] = [];
    const out = await runBulkGenerate(ids(250), async (b) => { sizes.push(b.length); return ok(b); }, { onProgress: (p) => seen.push(p.done) });
    expect(BULK_CHUNK).toBe(100); expect(sizes).toEqual([100, 100, 50]); expect(seen).toEqual([100, 200, 250]);
    expect(out.stopped).toBe('complete'); expect(out.results).toHaveLength(250); expect(out.notAttempted).toEqual([]);
  });
  it('cancelling between chunks keeps what is done and lists exactly what was not sent', async () => {
    const ctl = new AbortController(); let calls = 0;
    const out = await runBulkGenerate(ids(250), async (b) => { calls++; ctl.abort(); return ok(b); }, { signal: ctl.signal });
    expect(calls).toBe(1); expect(out.stopped).toBe('cancelled'); expect(out.results).toHaveLength(100); expect(out.notAttempted).toEqual(ids(250).slice(100));
  });
  it('a failing chunk stops the run, keeps earlier results and puts that chunk and the rest in notAttempted', async () => {
    const boom = new Error('network');
    let n = 0;
    const out = await runBulkGenerate(ids(250), async (b) => { if (++n === 2) throw boom; return ok(b); });
    expect(out.stopped).toBe('error'); expect(out.error).toBe(boom); expect(out.results).toHaveLength(100); expect(out.notAttempted).toEqual(ids(250).slice(100));
  });
  it('ids the server left out become failed, and ids it was never asked about are ignored', async () => {
    const out = await runBulkGenerate(['a', 'b'], async () => [{ variantId: 'a', status: 'generated', barcode: 'SFA' }, { variantId: 'zzz', status: 'generated', barcode: 'SFZ' }]);
    expect(out.results).toEqual([{ variantId: 'a', status: 'generated', barcode: 'SFA' }, { variantId: 'b', status: 'failed' }]);
  });
  it('empty input completes without calling the server, and duplicate ids are sent once', async () => {
    const gen = vi.fn(ok);
    expect((await runBulkGenerate([], gen)).stopped).toBe('complete'); expect(gen).not.toHaveBeenCalled();
    await runBulkGenerate(['a', 'a', 'b'], gen); expect(gen).toHaveBeenCalledWith(['a', 'b']);
  });
  it('honours a smaller chunk size', async () => {
    const sizes: number[] = []; await runBulkGenerate(ids(5), async (b) => { sizes.push(b.length); return ok(b); }, { chunkSize: 2 });
    expect(sizes).toEqual([2, 2, 1]);
  });
});

describe('summarise', () => {
  it('counts generated and already-had, lists problems with their status, and the unsent count', () => {
    const s = summarise({ stopped: 'error', notAttempted: ['x', 'y'], results: [
      { variantId: 'a', status: 'generated', barcode: 'SFA' }, { variantId: 'b', status: 'already_has_code', barcode: '123' },
      { variantId: 'c', status: 'inactive' }, { variantId: 'd', status: 'failed' }] });
    expect(s).toEqual({ generated: 1, alreadyHad: 1, problems: [{ variantId: 'c', status: 'inactive' }, { variantId: 'd', status: 'failed' }], notAttempted: 2 });
  });
});
