import { create } from 'zustand';

export type ThemePref = 'light' | 'dark' | 'system';
const THEME_KEY = 'storefront-theme';
const SCANNER_KEY = 'storefront-scanner-mode';

function read(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function write(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* storage blocked: preference is session-only */ } }

export function resolveTheme(pref: ThemePref): 'light' | 'dark' {
  if (pref === 'system') return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  return pref;
}
export function applyTheme(pref: ThemePref) {
  const theme = resolveTheme(pref);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#111713' : '#f8f7f3');
}

type Prefs = { theme: ThemePref; scannerMode: boolean; setTheme: (t: ThemePref) => void; setScannerMode: (v: boolean) => void };
export const usePrefs = create<Prefs>((set) => ({
  theme: ((read(THEME_KEY) as ThemePref | null) ?? 'system'),
  scannerMode: read(SCANNER_KEY) !== 'off',
  setTheme: (theme) => { write(THEME_KEY, theme); applyTheme(theme); set({ theme }); },
  setScannerMode: (scannerMode) => { write(SCANNER_KEY, scannerMode ? 'on' : 'off'); set({ scannerMode }); },
}));
