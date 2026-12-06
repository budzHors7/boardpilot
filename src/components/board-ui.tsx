import { Image } from 'expo-image';
import { Link, router } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/app-text';
import { TechnicalText } from '@/components/ui/technical-text';
import { WideContentWidth } from '@/constants/responsive-layout';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useBoardLayout } from '@/hooks/use-board-layout';
import { useBoardSession } from '@/hooks/use-board-session';
import { createThemedStyles, useAppearance, useTheme } from '@/hooks/use-theme';

const icons = {
  bluetooth: { android: 'bluetooth', ios: 'antenna.radiowaves.left.and.right', web: 'bluetooth' },
  check: { android: 'check', ios: 'checkmark', web: 'check' },
  chip: { android: 'memory', ios: 'cpu', web: 'memory' },
  collapse: { android: 'fullscreen_exit', ios: 'arrow.down.right.and.arrow.up.left', web: 'fullscreen_exit' },
  dark: { android: 'dark_mode', ios: 'moon', web: 'dark_mode' },
  expand: { android: 'fullscreen', ios: 'arrow.up.left.and.arrow.down.right', web: 'fullscreen' },
  external: { android: 'open_in_new', ios: 'arrow.up.right.square', web: 'open_in_new' },
  firmware: { android: 'system_update_alt', ios: 'arrow.down.to.line', web: 'system_update_alt' },
  folder: { android: 'folder', ios: 'folder', web: 'folder' },
  forward: { android: 'arrow_forward', ios: 'arrow.right', web: 'arrow_forward' },
  light: { android: 'light_mode', ios: 'sun.max', web: 'light_mode' },
  power: { android: 'bolt', ios: 'bolt', web: 'bolt' },
  project: { android: 'tune', ios: 'slider.horizontal.3', web: 'tune' },
  run: { android: 'play_arrow', ios: 'play.fill', web: 'play_arrow' },
  search: { android: 'search', ios: 'magnifyingglass', web: 'search' },
  settings: { android: 'settings', ios: 'gearshape', web: 'settings' },
  system: { android: 'devices', ios: 'desktopcomputer', web: 'devices' },
  usb: { android: 'usb', ios: 'cable.connector', web: 'usb' },
  wifi: { android: 'wifi', ios: 'wifi', web: 'wifi' },
} as const satisfies Record<string, SymbolViewProps['name']>;

type BoardIconName = keyof typeof icons;

export function BoardIcon({ name, color, size = 20 }: { name: BoardIconName; color?: string; size?: number }) {
  const colors = useTheme();
  return (
    <SymbolView
      name={icons[name]}
      tintColor={color ?? colors.accent}
      size={size}
      accessible={false}
      importantForAccessibility="no"
    />
  );
}

export function BoardMark({ size = 44 }: { size?: number }) {
  const { scheme } = useAppearance();
  const colors = useTheme();
  return (
    <Image
      source={require('@/assets/images/logo.svg')}
      style={{ width: size, height: size }}
      tintColor={scheme === 'light' ? colors.accent : undefined}
      contentFit="contain"
      accessible={false}
    />
  );
}

const sessionLabels = {
  disconnected: 'Disconnected',
  discovering: 'Searching for board',
  permission: 'USB permission',
  connecting: 'Connecting',
  identifying: 'Verifying board',
  monitoring: 'Serial open',
  ready: 'Connected',
  updating: 'Updating',
  recovery: 'Recovery needed',
  error: 'Connection issue',
} as const;

export function BoardScreen({
  title,
  intro,
  children,
  fixed = false,
  compact = false,
}: {
  title: string;
  intro: string;
  children: ReactNode;
  fixed?: boolean;
  compact?: boolean;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { twoColumns } = useBoardLayout();
  const { state } = useBoardSession();
  const colors = useTheme();
  const connected = state.status === 'ready' || state.status === 'monitoring';
  const statusColor = connected ? 'connected' : state.status === 'disconnected' ? 'disconnected' : 'pending';
  const contentStyle = [styles.content, compact && styles.compactContent, {
    maxWidth: twoColumns ? WideContentWidth : MaxContentWidth,
    paddingTop: insets.top + Spacing.three,
    paddingLeft: insets.left + Spacing.three,
    paddingRight: insets.right + Spacing.three,
  }];
  const content = (
    <>
      {!compact && <View style={styles.topBar}>
        <View style={styles.brand}>
          <View style={styles.brandMark}>
            <BoardMark size={40} />
          </View>
          <AppText variant="cardTitle">BoardPilot</AppText>
        </View>
        <View style={styles.topActions}>
          <View style={[styles.status, { backgroundColor: colors[`${statusColor}Surface`] }]}>
            <View style={[styles.statusDot, { backgroundColor: colors[statusColor] }]} />
            <AppText accessibilityLiveRegion="polite" variant="label" themeColor={statusColor}>
              {sessionLabels[state.status]}
            </AppText>
          </View>
          <BoardIconButton icon="settings" label="Settings" onPress={() => router.push('/settings')} />
        </View>
      </View>}
      <View style={styles.title}>
        <AppText accessibilityRole="header" variant={compact ? 'sectionTitle' : 'display'}>{title}</AppText>
        {!compact && <AppText themeColor="textSecondary">{intro}</AppText>}
      </View>
      {children}
    </>
  );
  return fixed ? (
    <View style={styles.screen}>
      <View style={[...contentStyle, styles.fixed]}>{content}</View>
    </View>
  ) : (
    <ScrollView style={styles.screen} contentContainerStyle={contentStyle}
      contentInsetAdjustmentBehavior="never" keyboardShouldPersistTaps="handled">
      {content}
    </ScrollView>
  );
}

export function BoardColumns({ children }: { children: [ReactNode, ReactNode] }) {
  const styles = useStyles();
  const { twoColumns } = useBoardLayout();

  return (
    <View style={[styles.columns, twoColumns && styles.columnRow]}>
      <View style={[styles.column, twoColumns && styles.columnWide]}>{children[0]}</View>
      <View style={[styles.column, twoColumns && styles.columnWide]}>{children[1]}</View>
    </View>
  );
}

export function Panel({
  children,
  tone = 'surface',
  style,
}: {
  children: ReactNode;
  tone?: 'surface' | 'accent' | 'terminal';
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  return (
    <View style={[styles.panel, tone === 'accent' && styles.accent, tone === 'terminal' && styles.terminal, style]}>
      {children}
    </View>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const styles = useStyles();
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
  const styles = useStyles();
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
  const styles = useStyles();
  const colors = useTheme();
  const color = secondary ? colors.accent : colors.onAccent;
  return (
    <Link href="/devices" asChild>
      <Pressable
        accessibilityRole="link"
        android_ripple={{ color: secondary ? colors.border : colors.backgroundSelected }}
        style={StyleSheet.flatten([styles.action, secondary && styles.secondaryAction])}>
        <AppText variant="button" style={{ color }}>Open Devices</AppText>
        <BoardIcon name="forward" color={color} />
      </Pressable>
    </Link>
  );
}

export function BoardAction({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  const styles = useStyles();
  const colors = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      android_ripple={{ color: colors.border }}
      style={[styles.action, styles.secondaryAction, disabled && styles.disabledAction]}>
      <AppText variant="button" themeColor="accent">{label}</AppText>
    </Pressable>
  );
}

export function BoardIconButton({ icon, label, onPress, disabled = false, expanded }: {
  icon: BoardIconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  expanded?: boolean;
}) {
  const styles = useStyles();
  const colors = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled, expanded }}
      disabled={disabled} onPress={onPress} android_ripple={{ color: colors.border }}
      style={[styles.iconButton, expanded && styles.expandedIcon, disabled && styles.disabledAction]}>
      <BoardIcon name={icon} size={24} />
    </Pressable>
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
  const styles = useStyles();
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
  return <DataRows rows={labels.map((label) => ({ label }))} />;
}

export function DataRows({ rows }: { rows: readonly { label: string; value?: string }[] }) {
  const styles = useStyles();
  return (
    <View>
      {rows.map(({ label, value }, index) => (
        <View
          key={label}
          accessible
          accessibilityLabel={`${label}, ${value ?? 'unavailable'}`}
          style={[styles.dataRow, index > 0 && styles.divider]}>
          <AppText themeColor="textSecondary" style={styles.dataLabel}>{label}</AppText>
          <TechnicalText themeColor={value ? 'text' : 'textSecondary'} style={styles.dataValue}>{value ?? '—'}</TechnicalText>
        </View>
      ))}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  fixed: { flex: 1, width: '100%', alignSelf: 'center' },
  compactContent: { gap: Spacing.two, paddingBottom: Spacing.two },
  disabledAction: { opacity: 0.5 },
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
  topActions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, marginStart: 'auto', maxWidth: '100%' },
  brandMark: {
    borderRadius: Radius.control,
    backgroundColor: colors.backgroundElement,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    gap: Spacing.two,
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.compact,
    borderRadius: Radius.pill,
  },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  title: { gap: Spacing.one },
  section: { gap: Spacing.compact },
  columns: { gap: Spacing.four },
  columnRow: { flexDirection: 'row', alignItems: 'flex-start' },
  column: { minWidth: 0, gap: Spacing.four },
  columnWide: { flex: 1 },
  panel: {
    gap: Spacing.three,
    padding: Spacing.three,
    borderRadius: Radius.panel,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.backgroundElement,
  },
  accent: { borderColor: colors.accent, backgroundColor: colors.backgroundSelected },
  terminal: { backgroundColor: colors.terminal },
  panelTitle: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.compact },
  panelIcon: {
    padding: Spacing.compact,
    borderRadius: Radius.control,
    backgroundColor: colors.backgroundSelected,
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
    backgroundColor: colors.accent,
    overflow: 'hidden',
  },
  secondaryAction: {
    backgroundColor: colors.backgroundSelected,
    alignSelf: 'flex-start',
  },
  iconButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.control,
    backgroundColor: colors.backgroundSelected,
    overflow: 'hidden',
  },
  expandedIcon: { borderColor: colors.accent, borderWidth: 1 },
  pressed: { opacity: 0.75 },
  choices: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.one,
    padding: Spacing.one,
    borderRadius: Radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.backgroundElement,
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
  selectedChoice: { backgroundColor: colors.backgroundSelected },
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
  dataValue: { flexShrink: 1, textAlign: 'right' },
  divider: { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth },
}));
