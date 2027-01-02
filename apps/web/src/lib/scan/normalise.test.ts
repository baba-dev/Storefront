import { describe, expect, it } from 'vitest';
import { normaliseScan } from './normalise';

describe('normaliseScan', () => {
  it.each([['4006381333931\r\n'], ['\t4006381333931'], [']E04006381333931'], ['  4006381333931  ']])('cleans scanner noise from %j', (raw) => {
    expect(normaliseScan(raw)).toEqual({ ok: true, code: '4006381333931' });
  });
  it('never changes digits', () => expect(normaliseScan('0036000291452')).toEqual({ ok: true, code: '0036000291452' }));
  it('rejects empty, oversized and non-ASCII input', () => {
    expect(normaliseScan('')).toEqual({ ok: false, reason: 'empty' });
    expect(normaliseScan(' \r\n')).toEqual({ ok: false, reason: 'empty' });
    expect(normaliseScan('x'.repeat(81))).toEqual({ ok: false, reason: 'too-long' });
    expect(normaliseScan('é1234')).toEqual({ ok: false, reason: 'non-ascii' });
  });
});
