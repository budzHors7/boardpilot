import { Platform, Text, type TextProps } from 'react-native';

import { FontFamilies, Typography, type ThemeColor, type TypographyVariant } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export interface AppTextProps extends TextProps {
  variant?: TypographyVariant;
  themeColor?: ThemeColor;
}

export function AppText({ variant = 'body', themeColor = 'text', style, ...props }: AppTextProps) {
  const theme = useTheme();
  const typography = Typography[variant];
  const fallback = Platform.OS !== 'android' && {
    fontFamily: typography.fontFamily === FontFamilies.jetBrainsMono
      ? Platform.select({ ios: 'ui-monospace', default: 'monospace' })
      : undefined,
  };

  return <Text {...props} style={[{ color: theme[themeColor] }, typography, fallback, style]} />;
}
