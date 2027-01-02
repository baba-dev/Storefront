import { describe, expect, it } from 'vitest';
import { createReadConfirmer } from './confirm-reads';

describe('read confirmer', () => {
  it('emits only after two identical consecutive reads', () => {
    const c = createReadConfirmer();
    expect([c('A'), c('A')]).toEqual([null, 'A']);
  });
  it('a different or empty read resets the streak', () => {
    const c = createReadConfirmer();
    expect([c('A'), c('B'), c('A'), c(null), c('A')]).toEqual([null, null, null, null, null]);
  });
  it('restarts the streak after emitting', () => {
    const c = createReadConfirmer();
    expect([c('A'), c('A'), c('A'), c('A')]).toEqual([null, 'A', null, 'A']);
  });
});
