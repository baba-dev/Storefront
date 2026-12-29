import { describe, expect, it } from 'vitest';
import { heroMode } from './hero-mode';

const capable = { reducedMotion: false, saveData: false, deviceMemory: 8, cores: 8 };
describe('heroMode', () => {
  it('animates on a capable device, and when the browser does not say what the device is', () => {
    expect(heroMode(capable)).toBe('webgl');
    expect(heroMode({ reducedMotion: false, saveData: false })).toBe('webgl');
  });
  it.each([
    ['the shopper asked for less motion', { reducedMotion: true }],
    ['data saver is on', { saveData: true }],
    ['the device is short of memory', { deviceMemory: 2 }],
    ['the device has a slow processor', { cores: 2 }],
  ])('stays still when %s', (_why, over) => expect(heroMode({ ...capable, ...over })).toBe('still'));
});
