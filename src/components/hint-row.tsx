import type { ReactNode } from 'react';
import { View, StyleSheet } from 'react-native';

import { Spacing } from '@/constants/theme';

import { ThemedView } from './themed-view';
import { AppText } from './ui/app-text';
import { TechnicalText } from './ui/technical-text';

type HintRowProps = {
  title?: string;
  hint?: ReactNode;
};

export function HintRow({
  title = 'Try editing',
  hint = <TechnicalText themeColor="textSecondary">app/index.tsx</TechnicalText>,
}: HintRowProps) {
  return (
    <View style={styles.stepRow}>
      <AppText variant="label">{title}</AppText>
      <ThemedView type="backgroundSelected" style={styles.codeSnippet}>
        <AppText themeColor="textSecondary">{hint}</AppText>
      </ThemedView>
    </View>
  );
}

const styles = StyleSheet.create({
  stepRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  codeSnippet: {
    flexShrink: 1,
    borderRadius: Spacing.two,
    paddingVertical: Spacing.half,
    paddingHorizontal: Spacing.two,
  },
});
