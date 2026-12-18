import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { KEYS, read, write } from '../lib/storage';

export type ThemePref = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const META_COLOURS: Record<ResolvedTheme, string> = { light: '#F4F5FA', dark: '#0B0C1E' };

export function resolveTheme(pref: ThemePref, systemDark: boolean): ResolvedTheme {
  if (pref === 'light' || pref === 'dark') return pref;
  return systemDark ? 'dark' : 'light';
}

function readPref(): ThemePref {
  const v = read(KEYS.theme);
  return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
}

const mq = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);

interface ThemeApi {
  pref: ThemePref;
  theme: ResolvedTheme;
  setPref: (p: ThemePref) => void;
}
const Ctx = createContext<ThemeApi | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(readPref);
  const [systemDark, setSystemDark] = useState<boolean>(() => mq()?.matches ?? false);
  const theme = resolveTheme(pref, systemDark);

  useEffect(() => {
    const m = mq();
    if (!m) return;
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    m.addEventListener('change', on);
    // Keep tabs in step when the choice changes in another tab.
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEYS.theme) setPrefState(readPref());
    };
    window.addEventListener('storage', onStorage);
    // Preview builds: the size switcher around the app can set the theme.
    const onMessage = (e: MessageEvent<{ type?: string; theme?: string }>) => {
      if (import.meta.env.VITE_PREVIEW !== '1' || e.origin !== window.location.origin) return;
      if (e.data?.type === 'rbr-theme' && (e.data.theme === 'light' || e.data.theme === 'dark')) setPrefState(e.data.theme);
    };
    window.addEventListener('message', onMessage);
    return () => {
      m.removeEventListener('change', on);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('message', onMessage);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.style.colorScheme = theme;
    // The browser bar and the iOS status bar follow the app, not the system, once the doctor picks.
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      m.setAttribute('content', META_COLOURS[theme]);
      m.removeAttribute('media');
    });
  }, [theme]);

  const setPref = useCallback((p: ThemePref) => {
    write(KEYS.theme, p);
    setPrefState(p);
  }, []);

  const value = useMemo(() => ({ pref, theme, setPref }), [pref, theme, setPref]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useTheme must be used inside ThemeProvider');
  return v;
}
