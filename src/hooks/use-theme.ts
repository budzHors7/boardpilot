import { useContext } from 'react';

import { Palettes, type Palette } from '@/constants/theme';
import { AppearanceContext } from '@/providers/appearance-provider';

export function useAppearance() {
  return useContext(AppearanceContext);
}

export function useTheme() {
  return Palettes[useAppearance().scheme];
}

export function createThemedStyles<Styles>(create: (colors: Palette) => Styles) {
  const styles = { light: create(Palettes.light), dark: create(Palettes.dark) };
  return function useStyles() {
    return styles[useAppearance().scheme];
  };
}
