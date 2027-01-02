import { describe, expect, it, vi } from 'vitest';
import { createHandlerStack, type ScanHandler } from './handler-stack';

const h = (id: string, extra: Partial<ScanHandler> = {}): ScanHandler => ({ id, onScan: vi.fn(), ...extra });

describe('handler stack', () => {
  it('latest registered wins at equal priority', () => {
    const s = createHandlerStack(); s.register(h('a')); s.register(h('b'));
    expect(s.pick(false)?.id).toBe('b');
  });
  it('higher priority beats recency', () => {
    const s = createHandlerStack(); s.register(h('a', { priority: 5 })); s.register(h('b'));
    expect(s.pick(false)?.id).toBe('a');
  });
  it('modal beats priority and is the only pick while an overlay is open', () => {
    const s = createHandlerStack(); s.register(h('page', { priority: 9 })); s.register(h('form', { modal: true }));
    expect(s.pick(false)?.id).toBe('form'); expect(s.pick(true)?.id).toBe('form'); expect(s.hasModal()).toBe(true);
  });
  it('skips blockOnOverlay handlers (default) while an overlay is open, unless opted out', () => {
    const s = createHandlerStack(); s.register(h('page')); s.register(h('free', { blockOnOverlay: false, priority: -1 }));
    expect(s.pick(true)?.id).toBe('free'); expect(s.pick(false)?.id).toBe('page');
    const t = createHandlerStack(); t.register(h('page')); expect(t.pick(true)).toBeUndefined();
  });
  it('unregister restores the previous handler', () => {
    const s = createHandlerStack(); s.register(h('a')); const off = s.register(h('b')); off();
    expect(s.pick(false)?.id).toBe('a'); expect(s.hasModal()).toBe(false);
  });
});
