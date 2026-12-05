import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { BoardScreen, Choices, Panel, Section } from '@/components/board-ui';
import { AppText } from '@/components/ui/app-text';
import { TechnicalText } from '@/components/ui/technical-text';
import { Colors, Radius, Spacing, Typography } from '@/constants/theme';

const modes = [
  { value: 'raw', label: 'Raw terminal' },
  { value: 'protocol', label: 'BoardPilot protocol' },
] as const;

type ConsoleMode = (typeof modes)[number]['value'];

export default function ConsoleScreen() {
  const [mode, setMode] = useState<ConsoleMode>('raw');
  const [drafts, setDrafts] = useState({ raw: '', protocol: '' });
  const draft = drafts[mode];

  function updateDraft(text: string) {
    setDrafts((current) => ({ ...current, [mode]: text }));
  }

  return (
    <BoardScreen title="Console" intro="Inspect serial traffic or BoardPilot protocol messages.">
      <Choices label="Console mode" options={modes} value={mode} onChange={setMode} />
      <Panel tone="terminal">
        <TechnicalText themeColor="pending">NO SESSION</TechnicalText>
        <View style={styles.emptyConsole}>
          <TechnicalText themeColor="textSecondary">
            {mode === 'raw'
              ? 'Serial output appears here when a transport is connected.'
              : 'Protocol events appear here when a compatible board is connected.'}
          </TechnicalText>
        </View>
      </Panel>

      <Section title="Command draft">
        <TextInput
          accessibilityLabel="Command draft"
          value={draft}
          onChangeText={updateDraft}
          placeholder={mode === 'raw' ? 'Type a command' : 'Type a protocol message'}
          placeholderTextColor={Colors.textSecondary}
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          multiline
          style={styles.input}
        />
        <AppText variant="caption" themeColor="textSecondary">
          Drafts stay in this session. Sending requires a connection.
        </AppText>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !draft }}
            disabled={!draft}
            onPress={() => updateDraft('')}
            style={({ pressed }) => [styles.clear, !draft && styles.disabled, pressed && styles.pressed]}>
            <AppText variant="button" themeColor="accent">Clear draft</AppText>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: true }} disabled style={styles.send}>
            <AppText variant="button" themeColor="textSecondary">Send</AppText>
          </Pressable>
        </View>
      </Section>
    </BoardScreen>
  );
}

const styles = StyleSheet.create({
  emptyConsole: { minHeight: 104, justifyContent: 'center' },
  input: {
    ...Typography.console,
    fontFamily: process.env.EXPO_OS === 'android' ? Typography.console.fontFamily : 'monospace',
    color: Colors.text,
    backgroundColor: Colors.terminal,
    borderColor: Colors.border,
    borderWidth: 1,
    borderRadius: Radius.control,
    padding: Spacing.compact,
    minHeight: 64,
    textAlignVertical: 'top',
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: Spacing.two },
  clear: { minHeight: 48, justifyContent: 'center', paddingHorizontal: Spacing.compact },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.75 },
  send: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: Spacing.four,
    borderRadius: Radius.control,
    backgroundColor: Colors.backgroundElement,
    opacity: 0.65,
  },
});
