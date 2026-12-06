import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';

import { Typography } from '@/constants/theme';
import { useAppearance, useTheme } from '@/hooks/use-theme';
import { AppearanceProvider } from '@/providers/appearance-provider';
import { BoardSessionProvider } from '@/providers/board-session-provider';

if (process.env.EXPO_OS === 'android') {
  SplashScreen.setOptions({ fade: true, duration: 180 });
}

export const unstable_settings = { initialRouteName: '(tabs)' };

export default function RootLayout() {
  return (
    <AppearanceProvider>
      <BoardSessionProvider>
        <Navigation />
      </BoardSessionProvider>
    </AppearanceProvider>
  );
}

function Navigation() {
  const { scheme } = useAppearance();
  const colors = useTheme();
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...base,
    colors: { ...base.colors, primary: colors.accent, background: colors.background,
      card: colors.background, text: colors.text, border: colors.border },
  };
  return (
    <ThemeProvider value={navigationTheme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerTintColor: colors.text, headerTitleStyle: Typography.cardTitle }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      </Stack>
    </ThemeProvider>
  );
}
