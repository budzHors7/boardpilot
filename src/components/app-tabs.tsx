import { NativeTabs } from 'expo-router/native-tabs';

import { BoardTabs } from '@/constants/board-tabs';
import { Typography } from '@/constants/theme';
import { useAppearance, useTheme } from '@/hooks/use-theme';

const { fontFamily, fontSize, fontWeight } = Typography.navigation;
const labelTypography = {
  fontFamily: process.env.EXPO_OS === 'android' ? fontFamily : undefined,
  fontSize,
  fontWeight,
};

export default function AppTabs() {
  const colors = useTheme();
  const { scheme } = useAppearance();
  return (
    <NativeTabs
      backgroundColor={colors.tabBar}
      blurEffect={scheme === 'dark' ? 'systemThinMaterialDark' : 'systemThinMaterialLight'}
      tabBarRespectsIMEInsets
      iconColor={{ default: colors.textSecondary, selected: colors.accent }}
      indicatorColor={colors.backgroundSelected}
      labelVisibilityMode="labeled"
      labelStyle={{
        default: { ...labelTypography, color: colors.textSecondary },
        selected: { ...labelTypography, color: colors.accent },
      }}>
      {BoardTabs.map(({ name, label, md, sf }) => (
        <NativeTabs.Trigger key={name} name={name}>
          <NativeTabs.Trigger.Icon md={md} sf={sf} />
          <NativeTabs.Trigger.Label>{label}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
