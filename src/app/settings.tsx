import Constants from 'expo-constants';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BoardColumns, BoardIcon, DataRows, Panel, Section } from '@/components/board-ui';
import { ExternalLink } from '@/components/external-link';
import { AppText } from '@/components/ui/app-text';
import { WideContentWidth } from '@/constants/responsive-layout';
import { MaxContentWidth, Radius, Spacing, type AppearancePreference } from '@/constants/theme';
import { BOARD_PROFILES } from '@/features/boards/board-profiles';
import { useBoardLayout } from '@/hooks/use-board-layout';
import { createThemedStyles, useAppearance, useTheme } from '@/hooks/use-theme';

const options = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
] as const satisfies readonly { value: AppearancePreference; label: string }[];

export default function SettingsScreen() {
  const { preference, setPreference } = useAppearance();
  const colors = useTheme();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { twoColumns } = useBoardLayout();

  return (
    <ScrollView style={styles.screen} contentContainerStyle={[styles.content, {
      maxWidth: twoColumns ? WideContentWidth : MaxContentWidth,
      paddingLeft: insets.left + Spacing.three,
      paddingRight: insets.right + Spacing.three,
      paddingBottom: insets.bottom + Spacing.four,
    }]}>
      <BoardColumns>
        <Section title="Appearance">
          <View accessibilityRole="radiogroup" accessibilityLabel="Appearance" style={styles.group}>
            {options.map(({ value, label }, index) => {
              const selected = preference === value;
              return (
                <Pressable key={value} accessibilityRole="radio" accessibilityLabel={label}
                  accessibilityState={{ checked: selected }} onPress={() => setPreference(value)}
                  android_ripple={{ color: colors.border }}
                  style={[styles.row, index > 0 && styles.divider, selected && styles.selected]}>
                  <BoardIcon name={value} color={selected ? colors.accent : colors.textSecondary} />
                  <AppText style={styles.label} themeColor={selected ? 'accent' : 'text'}>{label}</AppText>
                  {selected && <BoardIcon name="check" />}
                </Pressable>
              );
            })}
          </View>
        </Section>
        <Section title="About">
          <Panel>
            <AppText variant="cardTitle">BoardPilot</AppText>
            <AppText themeColor="textSecondary">
              Connect your development board to your Android device over USB. Use BoardPilot to inspect serial traffic, check live diagnostics, update firmware, and write and run MicroPython scripts in Studio.
            </AppText>
            <DataRows rows={[{ label: 'App version', value: Constants.expoConfig?.version }]} />
          </Panel>
          <Panel>
            <AppText variant="cardTitle" accessibilityRole="header">Supported boards</AppText>
            <View>
              {BOARD_PROFILES.map(({ id, displayName, productUrl }, index) => (
                <ExternalLink key={id} href={productUrl} asChild>
                  <Pressable accessibilityRole="link" accessibilityLabel={displayName}
                    accessibilityHint="Opens the Waveshare product page" android_ripple={{ color: colors.border }}
                    style={StyleSheet.flatten([styles.board, index > 0 && styles.divider])}>
                    <View style={styles.boardIcon}><BoardIcon name="chip" /></View>
                    <AppText style={styles.label}>{displayName}</AppText>
                    <BoardIcon name="external" color={colors.textSecondary} />
                  </Pressable>
                </ExternalLink>
              ))}
            </View>
          </Panel>
        </Section>
      </BoardColumns>
    </ScrollView>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { width: '100%', alignSelf: 'center', padding: Spacing.three, gap: Spacing.four },
  group: { borderRadius: Radius.panel, backgroundColor: colors.backgroundElement, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 54, padding: Spacing.three, gap: Spacing.three },
  board: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingVertical: Spacing.two, gap: Spacing.compact },
  boardIcon: {
    width: 36, height: 36, justifyContent: 'center', alignItems: 'center',
    borderRadius: Radius.control, backgroundColor: colors.backgroundSelected,
  },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  selected: { backgroundColor: colors.backgroundSelected },
  label: { flex: 1 },
}));
