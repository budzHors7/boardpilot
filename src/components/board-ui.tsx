import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { TechnicalText } from '@/components/ui/technical-text';
import { Colors, MaxContentWidth, Radius, Spacing } from '@/constants/theme';

const icons = {
  bluetooth: { android: 'bluetooth', ios: 'antenna.radiowaves.left.and.right', web: 'bluetooth' },
  chip: { android: 'memory', ios: 'cpu', web: 'memory' },
  firmware: { android: 'system_update_alt', ios: 'arrow.down.to.line', web: 'system_update_alt' },
  forward: { android: 'arrow_forward', ios: 'arrow.right', web: 'arrow_forward' },
  power: { android: 'bolt', ios: 'bolt', web: 'bolt' },
  usb: { android: 'usb', ios: 'cable.connector', web: 'usb' },
  wifi: { android: 'wifi', ios: 'wifi', web: 'wifi' },
} as const satisfies Record<string, SymbolViewProps['name']>;

type BoardIconName = keyof typeof icons;

export function BoardIcon({ name, color = Colors.accent }: { name: BoardIconName; color?: string }) {
  return (
    <SymbolView
      name={icons[name]}
      tintColor={color}
      size={20}
      accessible={false}
      importantForAccessibility="no"
    />
  );
}

export function BoardMark({ size = 44 }: { size?: number }) {
  return (
    <Image
      source={require('@/assets/images/logo.svg')}
      style={{ width: size, height: size }}
      contentFit="contain"
      accessible={false}
    />
  );
}

export function BoardScreen({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        {
          paddingTop: insets.top + Spacing.three,
          paddingLeft: insets.left + Spacing.three,
          paddingRight: insets.right + Spacing.three,
        },
      ]}
      contentInsetAdjustmentBehavior="never"
      keyboardShouldPersistTaps="handled">
      <View style={styles.topBar}>
        <View style={styles.brand}>
          <View style={styles.brandMark}>
            <BoardMark size={40} />
          </View>
          <AppText variant="cardTitle">BoardPilot</AppText>
        </View>
        <View style={styles.status}>
          <View style={styles.statusDot} />
          <AppText variant="label" themeColor="pending">Disconnected</AppText>
        </View>
      </View>
      <View style={styles.title}>
        <AppText accessibilityRole="header" variant="display">{title}</AppText>
        <AppText themeColor="textSecondary">{intro}</AppText>
      </View>
      {children}
    </ScrollView>
  );
}

export function Panel({
  children,
  tone = 'surface',
}: {
  children: ReactNode;
  tone?: 'surface' | 'accent' | 'terminal';
}) {
  return (
    <View style={[styles.panel, tone === 'accent' && styles.accent, tone === 'terminal' && styles.terminal]}>
      {children}
    </View>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText accessibilityRole="header" variant="sectionTitle">{title}</AppText>
      {children}
    </View>
  );
}

export function PanelTitle({
  icon,
  title,
  detail,
}: {
  icon: BoardIconName;
  title: string;
  detail: string;
}) {
  return (
    <View style={styles.panelTitle}>
      <View style={styles.panelIcon}>
        <BoardIcon name={icon} />
      </View>
      <View style={styles.panelCopy}>
        <AppText variant="cardTitle">{title}</AppText>
        <AppText themeColor="textSecondary">{detail}</AppText>
      </View>
    </View>
  );
}

export function DevicesLink({ secondary = false }: { secondary?: boolean }) {
  const color = secondary ? Colors.accent : Colors.onAccent;
  return (
    <Link href="/devices" asChild>
      <Pressable
        accessibilityRole="link"
        android_ripple={{ color: secondary ? Colors.border : Colors.backgroundSelected }}
        style={StyleSheet.flatten([styles.action, secondary && styles.secondaryAction])}>
        <AppText variant="button" style={{ color }}>Open Devices</AppText>
        <BoardIcon name="forward" color={color} />
      </Pressable>
    </Link>
  );
}

export function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View accessibilityRole="tablist" accessibilityLabel={label} style={styles.choices}>
      {options.map(({ value: option, label: text }) => {
        const selected = value === option;
        return (
          <Pressable
            key={option}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(option)}
            style={({ pressed }) => [
              styles.choice,
              selected && styles.selectedChoice,
              pressed && styles.pressed,
            ]}>
            <AppText
              variant="label"
              themeColor={selected ? 'accent' : 'textSecondary'}
              style={styles.center}>
              {text}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function UnavailableRows({ labels }: { labels: readonly string[] }) {
  return (
    <View>
      {labels.map((label, index) => (
        <View
          key={label}
          accessible
          accessibilityLabel={`${label}, unavailable`}
          style={[styles.dataRow, index > 0 && styles.divider]}>
          <AppText themeColor="textSecondary" style={styles.dataLabel}>{label}</AppText>
          <TechnicalText themeColor="textSecondary">—</TechnicalText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.background },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: MaxContentWidth,
    paddingBottom: Spacing.four,
    gap: Spacing.four,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  brandMark: {
    borderRadius: Radius.control,
    backgroundColor: Colors.backgroundElement,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.compact,
    borderRadius: Radius.pill,
    backgroundColor: Colors.pendingSurface,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: Colors.pending },
  title: { gap: Spacing.one },
  section: { gap: Spacing.compact },
  panel: {
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: Radius.panel,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    backgroundColor: Colors.backgroundElement,
  },
  accent: { borderColor: Colors.accent, backgroundColor: Colors.backgroundSelected },
  terminal: { backgroundColor: Colors.terminal },
  panelTitle: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.compact },
  panelIcon: {
    padding: Spacing.compact,
    borderRadius: Radius.control,
    backgroundColor: Colors.backgroundSelected,
  },
  panelCopy: { flex: 1, gap: Spacing.one },
  action: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.compact,
    borderRadius: Radius.control,
    backgroundColor: Colors.accent,
    overflow: 'hidden',
  },
  secondaryAction: {
    backgroundColor: Colors.backgroundSelected,
    alignSelf: 'flex-start',
  },
  pressed: { opacity: 0.75 },
  choices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.one,
    padding: Spacing.one,
    borderRadius: Radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    backgroundColor: Colors.backgroundElement,
  },
  choice: {
    flexGrow: 1,
    flexBasis: 62,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.two,
    borderRadius: Radius.control,
  },
  selectedChoice: { backgroundColor: Colors.backgroundSelected },
  center: { textAlign: 'center' },
  dataRow: {
    minHeight: 44,
    paddingVertical: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.three,
  },
  dataLabel: { flexShrink: 1 },
  divider: { borderTopColor: Colors.border, borderTopWidth: StyleSheet.hairlineWidth },
});
