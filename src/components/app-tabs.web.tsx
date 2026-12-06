import { Tabs, TabList, TabSlot, TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui';
import { type Ref } from 'react';
import { Pressable, StyleSheet, type PressableInstance } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { BoardTabs } from '@/constants/board-tabs';
import { Radius, Spacing } from '@/constants/theme';
import { createThemedStyles } from '@/hooks/use-theme';

export default function AppTabs() {
  const styles = useStyles();
  return (
    <Tabs style={styles.container}>
      <TabSlot style={styles.slot} />
      <TabList style={styles.tabList}>
        {BoardTabs.map(({ name, href, label }) => (
          <TabTrigger key={name} name={name} href={href} asChild>
            <TabButton>{label}</TabButton>
          </TabTrigger>
        ))}
      </TabList>
    </Tabs>
  );
}

function TabButton({ children, isFocused, ref, ...props }: TabTriggerSlotProps) {
  const styles = useStyles();
  return (
    <Pressable
      {...props}
      ref={ref as Ref<PressableInstance>}
      accessibilityState={{ selected: isFocused }}
      style={[styles.tab, isFocused && styles.selected]}>
      <AppText variant="navigation" themeColor={isFocused ? 'accent' : 'textSecondary'}>
        {children}
      </AppText>
    </Pressable>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  slot: { flex: 1 },
  tabList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    padding: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.backgroundElement,
  },
  tab: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: Spacing.compact,
    borderRadius: Radius.control,
  },
  selected: { backgroundColor: colors.backgroundSelected },
}));
