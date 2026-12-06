import { create } from 'zustand';

export type ThemePref = 'light' | 'dark' | 'system';
export type PrinterTransport = 'browser' | 'serial' | 'usb';
const THEME_KEY = 'storefront-theme';
export type RegisterShortcutPreset = 'default' | 'alternate' | 'off';
export function shortcutKeys(preset: RegisterShortcutPreset) {
  return preset === 'off' ? null : preset === 'alternate' ? { hold: 'F8', pay: 'F9' } : { hold: 'F2', pay: 'F4' };
}
export function registerShortcutAction(preset: RegisterShortcutPreset, e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): 'hold' | 'pay' | null {
  const keys = shortcutKeys(preset);
  if (!keys || e.altKey || e.shiftKey) return null;
  if (e.ctrlKey || e.metaKey) return e.key === 'Enter' && !(e.ctrlKey && e.metaKey) ? 'pay' : null;
  return e.key === keys.hold ? 'hold' : e.key === keys.pay ? 'pay' : null;
}
const REGISTER_SHORTCUTS_KEY = 'storefront-register-shortcuts';
const REGISTER_DENSITY_KEY = 'storefront-register-density';
const SCAN_SOUND_KEY = 'storefront-scan-sound';
const SCANNER_KEY = 'storefront-scanner-mode';
const PRINTER_TRANSPORT_KEY = 'storefront-printer-transport';
const PRINTER_COLS_KEY = 'storefront-printer-cols';
const AUTO_PRINT_KEY = 'storefront-auto-print';
const AUTO_KICK_KEY = 'storefront-auto-kick';

function read(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function write(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* storage blocked: preference is session-only */ } }

export function resolveTheme(pref: ThemePref): 'light' | 'dark' {
  if (pref === 'system') return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return pref;
}
export function applyTheme(pref: ThemePref) {
  const theme = resolveTheme(pref);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#050505' : '#f7f7f8');
}

type Prefs = {
  theme: ThemePref;
  scannerMode: boolean;
  scanSound: boolean;
  registerDensity: 'compact' | 'comfortable';
  registerShortcuts: RegisterShortcutPreset;
  setRegisterShortcuts: (preset: RegisterShortcutPreset) => void;
  printerTransport: PrinterTransport;
  printerCols: 32 | 48;
  autoPrintReceipt: boolean;
  autoKickDrawer: boolean;
  setTheme: (t: ThemePref) => void;
  setScannerMode: (v: boolean) => void;
  setScanSound: (v: boolean) => void;
  setRegisterDensity: (density: 'compact' | 'comfortable') => void;
  setPrinterTransport: (t: PrinterTransport) => void;
  setPrinterCols: (c: 32 | 48) => void;
  setAutoPrintReceipt: (v: boolean) => void;
  setAutoKickDrawer: (v: boolean) => void;
};

const readTransport = (): PrinterTransport => {
  const raw = read(PRINTER_TRANSPORT_KEY);
  return raw === 'serial' || raw === 'usb' ? raw : 'browser';
};

export const usePrefs = create<Prefs>((set) => ({
  theme: (() => { const value = read(THEME_KEY); return value === 'light' || value === 'dark' ? value : 'system'; })(),
  scannerMode: read(SCANNER_KEY) !== 'off',
  scanSound: read(SCAN_SOUND_KEY) === 'on',
  registerDensity: read(REGISTER_DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable',
  registerShortcuts: (() => { const value = read(REGISTER_SHORTCUTS_KEY); return value === 'alternate' || value === 'off' ? value : 'default'; })(),
  setRegisterShortcuts: (registerShortcuts) => { write(REGISTER_SHORTCUTS_KEY, registerShortcuts); set({ registerShortcuts }); },
  printerTransport: readTransport(),
  printerCols: read(PRINTER_COLS_KEY) === '32' ? 32 : 48,
  autoPrintReceipt: read(AUTO_PRINT_KEY) === 'on',
  autoKickDrawer: read(AUTO_KICK_KEY) !== 'off',
  setTheme: (theme) => { write(THEME_KEY, theme); applyTheme(theme); set({ theme }); },
  setRegisterDensity: (registerDensity) => { write(REGISTER_DENSITY_KEY, registerDensity); set({ registerDensity }); },
  setScanSound: (scanSound) => { write(SCAN_SOUND_KEY, scanSound ? 'on' : 'off'); set({ scanSound }); },
  setScannerMode: (scannerMode) => { write(SCANNER_KEY, scannerMode ? 'on' : 'off'); set({ scannerMode }); },
  setPrinterTransport: (printerTransport) => { write(PRINTER_TRANSPORT_KEY, printerTransport); set({ printerTransport }); },
  setPrinterCols: (printerCols) => { write(PRINTER_COLS_KEY, String(printerCols)); set({ printerCols }); },
  setAutoPrintReceipt: (autoPrintReceipt) => { write(AUTO_PRINT_KEY, autoPrintReceipt ? 'on' : 'off'); set({ autoPrintReceipt }); },
  setAutoKickDrawer: (autoKickDrawer) => { write(AUTO_KICK_KEY, autoKickDrawer ? 'on' : 'off'); set({ autoKickDrawer }); },
}));
