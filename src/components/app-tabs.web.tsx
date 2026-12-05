import { Tabs, TabList, TabSlot, TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui';
import { type Ref } from 'react';
import { Pressable, StyleSheet, type PressableInstance } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { BoardTabs } from '@/constants/board-tabs';
import { Colors, Radius, Spacing } from '@/constants/theme';

export default function AppTabs() {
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

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  slot: { flex: 1 },
  tabList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    padding: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    backgroundColor: Colors.backgroundElement,
  },
  tab: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: Spacing.compact,
    borderRadius: Radius.control,
  },
  selected: { backgroundColor: Colors.backgroundSelected },
});
