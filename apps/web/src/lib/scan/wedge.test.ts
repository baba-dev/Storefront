import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachWedge } from './wedge';

const key = (k: string, init: KeyboardEventInit = {}, target: EventTarget = window) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
const type = (s: string, target?: EventTarget) => { for (const c of s) key(c, {}, target); };
let off = () => {};
afterEach(() => { off(); vi.restoreAllMocks(); });

describe('attachWedge', () => {
  it('emits fast keys terminated by Enter', () => {
    const onCode = vi.fn(); off = attachWedge({ onCode, isBlocked: () => false });
    type('8901234'); key('Enter'); expect(onCode).toHaveBeenCalledWith('8901234');
  });
  it('ignores human-speed typing, short buffers and modifier chords', () => {
    const onCode = vi.fn(); off = attachWedge({ onCode, isBlocked: () => false });
    let now = 0; vi.spyOn(performance, 'now').mockImplementation(() => now);
    for (const c of '123456') { key(c); now += 200; } key('Enter');
    type('12'); key('Enter');
    now = 5000; type('123456'); key('c', { ctrlKey: true }); key('Enter');
    expect(onCode).not.toHaveBeenCalled();
  });
  it('is silent while blocked (ordinary text fields)', () => {
    const onCode = vi.fn(); off = attachWedge({ onCode, isBlocked: (e) => (e.target as HTMLElement)?.tagName === 'INPUT' });
    const input = document.createElement('input'); document.body.append(input);
    type('123456', input); key('Enter', {}, input); expect(onCode).not.toHaveBeenCalled(); input.remove();
  });
  it('treats Tab as a terminator for scanners configured with a Tab suffix, and swallows it', () => {
    const onCode = vi.fn(); off = attachWedge({ onCode, isBlocked: () => false });
    type('8901234'); const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }); window.dispatchEvent(ev);
    expect(onCode).toHaveBeenCalledWith('8901234'); expect(ev.defaultPrevented).toBe(true);
  });
  it('leaves an ordinary Tab (no fast burst) alone', () => {
    const onCode = vi.fn(); off = attachWedge({ onCode, isBlocked: () => false });
    const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }); window.dispatchEvent(ev);
    expect(onCode).not.toHaveBeenCalled(); expect(ev.defaultPrevented).toBe(false);
  });
  it('stops listening after cleanup', () => {
    const onCode = vi.fn(); attachWedge({ onCode, isBlocked: () => false })(); type('123456'); key('Enter'); expect(onCode).not.toHaveBeenCalled();
  });
});
