import { Stack } from 'expo-router';

import { Typography } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export default function ControlLayout() {
  const colors = useTheme();
  return (
    <Stack screenOptions={{
      contentStyle: { backgroundColor: colors.background },
      headerStyle: { backgroundColor: colors.backgroundElement },
      headerTintColor: colors.text,
      headerTitleStyle: Typography.cardTitle,
    }}>
      <Stack.Screen name="index" options={{ headerShown: false, title: 'Control' }} />
      <Stack.Screen name="studio/index" options={{ title: 'Studio' }} />
      <Stack.Screen name="studio/[projectId]" options={{ title: 'Editor' }} />
    </Stack>
  );
}
