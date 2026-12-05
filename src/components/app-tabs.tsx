import { NativeTabs } from 'expo-router/native-tabs';

import { BoardTabs } from '@/constants/board-tabs';
import { Colors, Typography } from '@/constants/theme';

const { fontFamily, fontSize, fontWeight } = Typography.navigation;
const labelTypography = {
  fontFamily: process.env.EXPO_OS === 'android' ? fontFamily : undefined,
  fontSize,
  fontWeight,
};

export default function AppTabs() {
  return (
    <NativeTabs
      backgroundColor={Colors.backgroundElement}
      iconColor={{ default: Colors.textSecondary, selected: Colors.accent }}
      indicatorColor={Colors.backgroundSelected}
      labelVisibilityMode="labeled"
      labelStyle={{
        default: { ...labelTypography, color: Colors.textSecondary },
        selected: { ...labelTypography, color: Colors.accent },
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
