import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { AppText } from '@/components/ui/app-text';
import { Radius, Spacing, Typography } from '@/constants/theme';
import { createThemedStyles, useTheme } from '@/hooks/use-theme';

export const useStudioStyles = createThemedStyles((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  page: { padding: Spacing.three, gap: Spacing.three },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  field: { gap: Spacing.one },
  input: {
    ...Typography.body,
    color: colors.text, backgroundColor: colors.terminal, borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth, borderRadius: Radius.control,
    paddingHorizontal: Spacing.compact, minHeight: 48,
  },
}));

export function StudioField({ label, ...props }: TextInputProps & { label: string }) {
  const studioStyles = useStudioStyles();
  const colors = useTheme();
  return (
    <View style={studioStyles.field}>
      <AppText variant="label" themeColor="textSecondary">{label}</AppText>
      <TextInput accessibilityLabel={label} placeholderTextColor={colors.textSecondary}
        returnKeyType="done" style={studioStyles.input} {...props} />
    </View>
  );
}

export function studioError(error: unknown) {
  return error instanceof Error ? error.message : 'Studio could not complete the request.';
}
