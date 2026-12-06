import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  Alert, Keyboard, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, TextInput, View,
  useWindowDimensions, type ScrollViewInstance,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { BoardAction, BoardIconButton, BoardScreen, Choices, Panel } from '@/components/board-ui';
import { AppText } from '@/components/ui/app-text';
import { TechnicalText } from '@/components/ui/technical-text';
import { Radius, Spacing, Typography } from '@/constants/theme';
import { createThemedStyles, useTheme } from '@/hooks/use-theme';
import { useBoardSession, useSerialTraffic } from '@/hooks/use-board-session';

const modes = [
  { value: 'terminal', label: 'Terminal' },
  { value: 'raw', label: 'Raw bytes' },
  { value: 'debug', label: 'Debug' },
] as const;

type ConsoleMode = (typeof modes)[number]['value'];

export default function ConsoleScreen() {
  const styles = useStyles();
  const colors = useTheme();
  const { view } = useLocalSearchParams<{ view?: string }>();
  const mode: ConsoleMode = modes.find(({ value }) => value === view)?.value ?? 'terminal';
  const { height } = useWindowDimensions();
  const [keyboardVisible, setKeyboardVisible] = useState(() => Keyboard.isVisible());
  const compact = height < 560 || keyboardVisible;
  const { state, disconnect, sendMicroPythonLine, interruptMicroPython } = useBoardSession();
  const { traffic, clear } = useSerialTraffic();
  const output = useRef<ScrollViewInstance>(null);
  const followsTail = useRef(true);
  const offset = useRef(0);
  const restoreScroll = useRef<number | 'end' | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const live = state.status === 'ready' || state.status === 'monitoring' || state.status === 'identifying';
  const sessionId = state.status === 'monitoring' && (state.microPython || state.microPythonUsb)
    ? state.connection.sessionId : undefined;
  const promptReady = state.status === 'monitoring' && !!state.replReady && !!sessionId;
  const script = state.status === 'monitoring' ? state.script : undefined;
  const [command, setCommand] = useState<{ sessionId: string; text: string }>();
  const [feedback, setFeedback] = useState<{ sessionId: string; text: string }>();
  const text = sessionId && command?.sessionId === sessionId ? command.text : '';
  const protocolIds = new Set(traffic.protocol.map(({ id }) => id));
  const entries = mode === 'debug' ? [...traffic.debug].reverse()
    : mode === 'raw' ? traffic.raw : [...traffic.serialText, ...traffic.protocol].sort((a, b) => a.id - b.id);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const keyboardBehavior = Platform.select({ android: 'height', ios: 'padding' } as const);

  async function send() {
    if (!sessionId) return;
    setFeedback(undefined);
    if (!await sendMicroPythonLine(text)) {
      setFeedback({ sessionId, text: 'Could not send. Wait for >>> and enter one short Python line.' });
    } else {
      setCommand((current) => current?.sessionId === sessionId && current.text === text ? undefined : current);
    }
  }

  function changeFullScreen(next: boolean) {
    restoreScroll.current = followsTail.current ? 'end' : offset.current;
    setFullScreen(next);
  }

  function confirmInterrupt() {
    if (!sessionId) return;
    Alert.alert('Interrupt MicroPython?', 'Ctrl+C stops the code currently running and can return you to the Python prompt.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Interrupt', onPress: async () => {
        const sent = await interruptMicroPython(sessionId);
        setFeedback(sent ? undefined : { sessionId, text: 'Could not interrupt this USB session.' });
      } },
    ]);
  }

  const consolePanel = (
    <Panel tone="terminal" style={[styles.fill, compact && styles.compactPanel, fullScreen && styles.fullScreenPanel]}>
      <View style={styles.heading}>
        <AppText accessibilityRole={fullScreen ? 'header' : undefined} variant="label"
          themeColor={live ? 'accent' : 'textSecondary'} style={styles.headingText}>
          {mode === 'raw' ? 'Hexadecimal USB traffic · RX from board · TX to board'
            : mode === 'debug' ? 'USB and firmware events · Newest first · UTC'
            : sessionId ? 'MicroPython terminal' : state.status === 'ready' ? 'BoardPilot firmware traffic'
              : live ? 'Live USB serial traffic' : 'USB session inactive'}
        </AppText>
        {mode === 'terminal' && (
          <BoardIconButton icon={fullScreen ? 'collapse' : 'expand'}
            label={fullScreen ? 'Exit full screen' : 'Full screen'} onPress={() => changeFullScreen(!fullScreen)} />
        )}
      </View>
      <ScrollView key={mode} ref={output} style={styles.fill} contentContainerStyle={styles.rows}
        accessibilityLabel={mode === 'terminal' ? 'Serial output' : mode === 'raw' ? 'Raw USB bytes' : 'Debug log'}
        keyboardShouldPersistTaps="handled"
        maintainVisibleContentPosition={mode === 'debug' ? undefined : { minIndexForVisible: 0 }}
        onScroll={({ nativeEvent: { contentSize, contentOffset, layoutMeasurement } }) => {
          offset.current = contentOffset.y;
          followsTail.current = contentSize.height - contentOffset.y - layoutMeasurement.height <= 40;
        }}
        scrollEventThrottle={32}
        onContentSizeChange={() => {
          const restore = restoreScroll.current;
          restoreScroll.current = null;
          if (typeof restore === 'number') {
            output.current?.scrollTo({ y: restore, animated: false });
          } else if (mode !== 'debug' && (restore === 'end' || followsTail.current)) {
            output.current?.scrollToEnd({ animated: false });
          }
        }}>
        {entries.length === 0 && <TechnicalText themeColor="textSecondary">
          {mode === 'raw' ? 'USB bytes appear here as they are sent and received.'
            : mode === 'debug' ? 'Permission results, connection events, and errors appear here.'
              : live ? 'Waiting for board output.' : 'Board output appears here. Open Devices to connect to a board.'}
        </TechnicalText>}
        {entries.map((row) => (
          <View key={row.id} style={styles.traceRow}>
            {'direction' in row ? (
              <>
                <TechnicalText themeColor="accent" variant="console">
                  {row.time}{' · '}{row.direction}{protocolIds.has(row.id) ? ' · BoardPilot message' : ''}
                  {row.byteLength === undefined ? '' : ' · ' + row.byteLength + ' bytes'}
                </TechnicalText>
                <TechnicalText selectable variant="console">
                  {row.text}{(row.byteLength ?? 0) > 128 ? ' …' : ''}
                </TechnicalText>
              </>
            ) : (
              <TechnicalText selectable variant="console" themeColor={row.level === 'info' ? 'text' : 'pending'}>
                {row.time + ' · ' + row.stage.toUpperCase() + ' · ' + row.level.toUpperCase() +
                  (row.code ? ' · ' + row.code : '') + '\n' + row.text}
              </TechnicalText>
            )}
          </View>
        ))}
      </ScrollView>
      {mode === 'terminal' && script && (
        <AppText accessibilityLiveRegion="polite" variant="caption" themeColor={script.phase === 'failed' ? 'pending' : 'textSecondary'}>
          {script.phase === 'sending' ? 'Sending ' + script.file + '…'
            : script.phase === 'running' ? 'Running ' + script.file + '…'
              : script.file + ' · ' + script.message}
        </AppText>
      )}
      {mode === 'terminal' && sessionId && script?.phase !== 'sending' && script?.phase !== 'running' && (
        <>
          <AppText variant="caption" themeColor={promptReady ? 'textSecondary' : 'pending'} accessibilityLiveRegion="polite">
            {feedback?.sessionId === sessionId ? feedback.text : promptReady
              ? 'Ready at >>>. Try help() or print(1 + 1).'
              : 'Waiting for >>>. Interrupt can stop running Python code.'}
          </AppText>
          <View style={styles.commandRow}>
            <TextInput
              accessibilityLabel="MicroPython command"
              value={text}
              onChangeText={(text) => setCommand({ sessionId, text })}
              onSubmitEditing={() => { if (promptReady && text.trim()) void send(); }}
              placeholder="help()"
              placeholderTextColor={colors.textSecondary}
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect={false}
              returnKeyType="send"
              maxLength={512}
              style={styles.input}
            />
            <BoardAction label="Send" disabled={!promptReady || !text.trim()} onPress={() => void send()} />
          </View>
        </>
      )}
      {!keyboardVisible &&
        (state.status === 'monitoring' || traffic.raw.length > 0 || traffic.debug.length > 0) && (
        <ScrollView horizontal style={styles.actionScroll} contentContainerStyle={styles.actions}
          keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}>
          {mode === 'terminal' && sessionId && !promptReady && script?.phase !== 'sending' &&
            <BoardAction label={script?.phase === 'running' ? 'Stop script' : 'Interrupt'} onPress={confirmInterrupt} />}
          {state.status === 'monitoring' && <BoardAction label="Disconnect" onPress={() => void disconnect()} />}
          {(traffic.raw.length > 0 || traffic.debug.length > 0) &&
            <BoardAction label="Clear console" onPress={() => { followsTail.current = true; clear(); }} />}
        </ScrollView>
      )}
    </Panel>
  );

  if (fullScreen) {
    return (
      <Modal visible presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent
        onRequestClose={() => changeFullScreen(false)}>
        <SafeAreaProvider>
          <KeyboardAvoidingView behavior={keyboardBehavior} style={styles.fullScreen}>
            <SafeAreaView style={styles.fill}>{consolePanel}</SafeAreaView>
          </KeyboardAvoidingView>
        </SafeAreaProvider>
      </Modal>
    );
  }

  return (
    <KeyboardAvoidingView behavior={keyboardBehavior} style={styles.fill}>
      <BoardScreen title="Console" intro="Talk to MicroPython or inspect USB traffic." fixed compact={compact}>
        {!keyboardVisible && <Choices label="Console mode" options={modes} value={mode} onChange={(view) => {
          followsTail.current = true;
          router.setParams({ view });
        }} />}
        {consolePanel}
      </BoardScreen>
    </KeyboardAvoidingView>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  fullScreen: { flex: 1, backgroundColor: colors.terminal },
  fullScreenPanel: { borderWidth: 0, borderRadius: 0 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  headingText: { flex: 1 },
  compactPanel: { gap: Spacing.two, padding: Spacing.two },
  rows: { gap: Spacing.three },
  traceRow: { gap: Spacing.one },
  commandRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  actionScroll: { flexGrow: 0 },
  actions: { gap: Spacing.two },
  input: {
    ...Typography.console,
    fontFamily: process.env.EXPO_OS === 'android' ? Typography.console.fontFamily : 'monospace',
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    color: colors.text,
    backgroundColor: colors.background,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.compact,
  },
}));
