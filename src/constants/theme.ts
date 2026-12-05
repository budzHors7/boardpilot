export { FontFamilies, Typography, type TypographyVariant } from './typography';

export const Colors = {
  background: '#101114',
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
  terminal: '#13151A',
} as const;

export type ThemeColor = keyof typeof Colors;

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
