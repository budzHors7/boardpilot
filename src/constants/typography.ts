import type { TextStyle } from 'react-native';

export const FontFamilies = {
  spaceGrotesk: 'Space Grotesk',
  jetBrainsMono: 'JetBrains Mono',
} as const;

const { spaceGrotesk, jetBrainsMono } = FontFamilies;
const tabularNumerals = ['tabular-nums'] satisfies TextStyle['fontVariant'];

export const Typography = {
  display: { fontFamily: spaceGrotesk, fontWeight: '700', fontSize: 28, lineHeight: 36 },
  screenTitle: { fontFamily: spaceGrotesk, fontWeight: '600', fontSize: 24, lineHeight: 32 },
  sectionTitle: { fontFamily: spaceGrotesk, fontWeight: '600', fontSize: 18, lineHeight: 24 },
  cardTitle: { fontFamily: spaceGrotesk, fontWeight: '500', fontSize: 16, lineHeight: 22 },
  body: { fontFamily: spaceGrotesk, fontWeight: '400', fontSize: 14, lineHeight: 20 },
  button: { fontFamily: spaceGrotesk, fontWeight: '500', fontSize: 14, lineHeight: 20 },
  label: { fontFamily: spaceGrotesk, fontWeight: '500', fontSize: 12, lineHeight: 16 },
  caption: { fontFamily: spaceGrotesk, fontWeight: '400', fontSize: 12, lineHeight: 16 },
  navigation: { fontFamily: spaceGrotesk, fontWeight: '500', fontSize: 12, lineHeight: 16 },
  metric: {
    fontFamily: jetBrainsMono,
    fontWeight: '500',
    fontSize: 26,
    lineHeight: 34,
    fontVariant: tabularNumerals,
  },
  technical: {
    fontFamily: jetBrainsMono,
    fontWeight: '400',
    fontSize: 12,
    lineHeight: 18,
    fontVariant: tabularNumerals,
  },
  console: {
    fontFamily: jetBrainsMono,
    fontWeight: '400',
    fontSize: 12,
    lineHeight: 18,
    fontVariant: tabularNumerals,
  },
} as const satisfies Record<string, TextStyle>;

export type TypographyVariant = keyof typeof Typography;
