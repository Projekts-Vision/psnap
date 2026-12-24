import { useCallback, useEffect, useState } from 'react';
import { PREFERENCES_STORAGE_KEY, PreferencesStore } from '@/storage/repositories/PreferencesStore';
import {
  applyTheme,
  isThemeMode,
  resolveTheme,
  watchSystemTheme,
  type ResolvedTheme,
  type ThemeMode,
} from '@/ui/themes/theme';

export type { ResolvedTheme, ThemeMode };

const LEGACY_STORAGE_KEY = 'psnap.theme';

function readLocalTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const rawPrefs = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (rawPrefs) {
      const parsed = JSON.parse(rawPrefs) as { theme?: unknown };
      if (isThemeMode(parsed.theme)) return parsed.theme;
    }
    const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (isThemeMode(raw)) return raw;
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
  return 'dark';
}

function mirrorLocalTheme(mode: ThemeMode): void {
  try {
    window.localStorage.setItem(LEGACY_STORAGE_KEY, mode);
  } catch {
    // Ignore storage write errors.
  }
}

export interface UseThemeResult {
  theme: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setTheme: (next: ThemeMode) => void;
  cycleTheme: () => void;
}

export function useTheme(): UseThemeResult {
  const [theme, setThemeState] = useState<ThemeMode>(readLocalTheme);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => resolveTheme(theme));

  useEffect(() => {
    let active = true;
    const store = new PreferencesStore();

    store
      .get()
      .then((prefs) => {
        if (!active) return;
        if (isThemeMode(prefs.theme)) {
          setThemeState(prefs.theme);
          mirrorLocalTheme(prefs.theme);
        }
      })
      .catch(() => {
        // Fallback to localStorage value on read error.
      });

    const unsubStore = store.subscribe((prefs) => {
      if (!active) return;
      if (isThemeMode(prefs.theme)) {
        setThemeState(prefs.theme);
        mirrorLocalTheme(prefs.theme);
      }
    });

    const onStorage = (event: StorageEvent): void => {
      if (event.key === LEGACY_STORAGE_KEY && isThemeMode(event.newValue)) {
        setThemeState(event.newValue);
      } else if (event.key === PREFERENCES_STORAGE_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue) as { theme?: unknown };
          if (isThemeMode(parsed.theme)) setThemeState(parsed.theme);
        } catch {
          // Ignore malformed localStorage payload.
        }
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      active = false;
      unsubStore();
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    setResolvedTheme(applyTheme(theme));
    if (theme !== 'system') return undefined;
    return watchSystemTheme((next) => {
      setResolvedTheme(next);
      applyTheme('system');
    });
  }, [theme]);

  const setTheme = useCallback((next: ThemeMode): void => {
    setThemeState(next);
    mirrorLocalTheme(next);
    const store = new PreferencesStore();
    store.set({ theme: next }).catch(() => {
      // Non-fatal fallback; localStorage already mirrors the preference.
    });
  }, []);

  const cycleTheme = useCallback((): void => {
    const order: ThemeMode[] = ['dark', 'light', 'system'];
    setTheme(order[(order.indexOf(theme) + 1) % order.length] ?? 'dark');
  }, [theme, setTheme]);

  return { theme, resolvedTheme, setTheme, cycleTheme };
}
