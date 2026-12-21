import { describe, expect, it } from 'vitest';
import { createDuplicateGuard } from './duplicate-guard';

describe('camera duplicate guard', () => {
  it('suppresses the same camera code inside 1500 ms and re-arms at 1500 ms', () => {
    const dup = createDuplicateGuard();
    expect([dup('A', 0, 'camera'), dup('A', 1000, 'camera'), dup('A', 1499, 'camera'), dup('A', 1500, 'camera'), dup('A', 2000, 'camera')]).toEqual([false, true, true, false, true]);
  });
  it('never suppresses wedge or manual scans, or a different code', () => {
    const dup = createDuplicateGuard();
    expect([dup('A', 0, 'wedge'), dup('A', 1, 'wedge'), dup('A', 2, 'manual'), dup('A', 3, 'camera'), dup('B', 4, 'camera')]).toEqual([false, false, false, false, false]);
  });
});
