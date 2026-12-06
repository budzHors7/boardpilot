export { FontFamilies, Typography, type TypographyVariant } from './typography';

const dark = {
  background: '#000000',
  backgroundElement: '#1C1E23',
  backgroundSelected: '#26314C',
  border: '#303542',
  text: '#F2F4FA',
  textSecondary: '#A9AFBD',
  textLink: '#91AAFF',
  accent: '#91AAFF',
  onAccent: '#11182B',
  pending: '#F1BF74',
  pendingSurface: '#2A231B',
  connected: '#91E4AC',
  connectedSurface: '#13281D',
  disconnected: '#F5A1A8',
  disconnectedSurface: '#32191D',
  terminal: '#13151A',
  tabBar: '#1C1E2399',
};

export type ThemeColor = keyof typeof dark;
export type Palette = Record<ThemeColor, string>;
export type ColorScheme = 'light' | 'dark';
export type AppearancePreference = ColorScheme | 'system';

export const Palettes: Record<ColorScheme, Palette> = {
  dark,
  light: {
    background: '#FFFFFF',
    backgroundElement: '#F4F6FB',
    backgroundSelected: '#E2E9FE',
    border: '#DCE1EC',
    text: '#151925',
    textSecondary: '#4F586B',
    textLink: '#304BAF',
    accent: '#304BAF',
    onAccent: '#FFFFFF',
    pending: '#774906',
    pendingSurface: '#FFF0D8',
    connected: '#14643B',
    connectedSurface: '#DEF4E6',
    disconnected: '#982534',
    disconnectedSurface: '#FCE8EB',
    terminal: '#F5F7FB',
    tabBar: '#F4F6FB99',
  },
};

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  compact: 12,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const Radius = { control: 12, panel: 20, pill: 999 } as const;
export const MaxContentWidth = 640;
