import Storage from 'expo-sqlite/kv-store';
import { createContext, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import type { AppearancePreference, ColorScheme } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

const key = 'boardpilot.appearance';

type Appearance = {
  preference: AppearancePreference;
  scheme: ColorScheme;
  setPreference: (preference: AppearancePreference) => void;
};

export const AppearanceContext = createContext<Appearance>({
  preference: 'system', scheme: 'dark', setPreference: () => {},
});

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, updatePreference] = useState<AppearancePreference>('system');
  const changed = useRef(false);
  const save = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    const read = async () => process.env.EXPO_OS === 'web'
      ? localStorage.getItem(key) : Storage.getItemAsync(key);
    void read().then((saved) => {
      if (active && !changed.current && (saved === 'system' || saved === 'light' || saved === 'dark')) {
        updatePreference(saved);
      }
    }).catch((error: unknown) => console.warn('Could not restore appearance preference.', error));
    return () => { active = false; };
  }, []);

  const setPreference = useCallback((next: AppearancePreference) => {
    changed.current = true;
    updatePreference(next);
    save.current = save.current.then(async () => {
      if (process.env.EXPO_OS === 'web') localStorage.setItem(key, next);
      else await Storage.setItemAsync(key, next);
    }).catch((error: unknown) => console.warn('Could not save appearance preference.', error));
  }, []);

  const scheme = preference === 'system' ? system ?? 'dark' : preference;
  return <AppearanceContext.Provider value={{ preference, scheme, setPreference }}>{children}</AppearanceContext.Provider>;
}
