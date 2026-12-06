import { describe, expect, it } from 'vitest';
import { registerShortcutAction, shortcutKeys } from './prefs';

const key = (key: string, modifiers: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers });
describe('register shortcut presets', () => {
  it('keeps existing keys by default and switches to alternate keys', () => {
    expect(shortcutKeys('default')).toEqual({hold:'F2',pay:'F4'});
    expect(registerShortcutAction('default', key('F2'))).toBe('hold');
    expect(registerShortcutAction('default', key('F4'))).toBe('pay');
    expect(registerShortcutAction('alternate', key('F2'))).toBeNull();
    expect(registerShortcutAction('alternate', key('F4'))).toBeNull();
    expect(registerShortcutAction('alternate', key('F8'))).toBe('hold');
    expect(registerShortcutAction('alternate', key('F9'))).toBe('pay');
  });
  it('disables action shortcuts without affecting barcode input', () => {
    expect(shortcutKeys('off')).toBeNull();
    for (const k of ['F2','F4','F8','F9','Enter','/','1']) expect(registerShortcutAction('off', key(k))).toBeNull();
    expect(registerShortcutAction('off', key('Enter', {ctrlKey:true}))).toBeNull();
    expect(registerShortcutAction('default', key('Enter'))).toBeNull();
  });
  it('ignores conflicting modifiers and retains explicit Ctrl/Meta Enter', () => {
    expect(registerShortcutAction('default', key('F4',{altKey:true}))).toBeNull();
    expect(registerShortcutAction('default', key('F4',{ctrlKey:true}))).toBeNull();
    expect(registerShortcutAction('alternate', key('F8',{shiftKey:true}))).toBeNull();
    expect(registerShortcutAction('default', key('Enter',{ctrlKey:true}))).toBe('pay');
    expect(registerShortcutAction('alternate', key('Enter',{metaKey:true}))).toBe('pay');
  });
});
