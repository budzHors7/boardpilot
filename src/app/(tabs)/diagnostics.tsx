import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, TextInput } from 'react-native';

import { BoardAction, BoardColumns, BoardScreen, Choices, DataRows, Panel, PanelTitle, Section } from '@/components/board-ui';
import { SystemHistoryChart } from '@/components/system-history-chart';
import { AppText } from '@/components/ui/app-text';
import { Radius, Spacing, Typography } from '@/constants/theme';
import { createThemedStyles, useTheme } from '@/hooks/use-theme';
import {
  isWaveshareGpio,
  reportsRp2350,
  type Rp2350PinReading,
  type Rp2350SystemReadings,
} from '@/features/session/rp2350-diagnostics';
import { recordSystemSample, SYSTEM_REFRESH_MS, type SystemSample } from '@/features/session/rp2350-history';
import { useBoardSession } from '@/hooks/use-board-session';

const views = [
  { value: 'system', label: 'System' },
  { value: 'power', label: 'Power' },
  { value: 'pins', label: 'Pins' },
] as const;

type DiagnosticView = (typeof views)[number]['value'];

export default function DiagnosticsScreen() {
  const [selected, setSelected] = useState<DiagnosticView>('system');
  const { state, readRp2350System, readRp2350Pin } = useBoardSession();
  const monitoring = state.status === 'monitoring';
  const rp2350 = monitoring && reportsRp2350(state.microPython?.machine);
  const title = selected === 'system' ? 'System readings' : selected === 'pins' ? 'Pin readings' : 'Power readings';

  return (
    <BoardScreen title="Diagnostics" intro="Inspect system health, power, and pins.">
      <Choices label="Diagnostic view" options={views} value={selected} onChange={setSelected} />
      <Section title={title}>
        {selected === 'power' ? (
          <Panel>
            <PanelTitle icon="power" title="USB power measurements unavailable"
              detail={rp2350 || state.status === 'ready'
                ? 'The Waveshare RP2350 USB-A and USB-C boards do not provide USB voltage, current, or wattage telemetry. These readings require a separate USB power meter.'
                : 'The connected hardware must report USB voltage and current to show power here.'} />
          </Panel>
        ) : !monitoring || !rp2350 ? (
          <Panel>
            <PanelTitle icon="chip" title="Live readings unavailable"
              detail={state.status === 'ready'
                ? 'The current BoardPilot firmware does not report system or pin telemetry. These readings use MicroPython on the Waveshare RP2350.'
                : monitoring && state.microPython
                  ? 'This MicroPython board does not have a supported diagnostics profile. Live reads currently support the Waveshare RP2350.'
                  : 'Connect a Waveshare RP2350 running MicroPython to read live values.'} />
          </Panel>
        ) : selected === 'system' ? (
          <SystemReadings key={state.connection.sessionId} ready={!!state.replReady} read={readRp2350System} />
        ) : (
          <Panel>
            <PinReadings key={state.connection.sessionId} ready={!!state.replReady} read={readRp2350Pin} />
          </Panel>
        )}
      </Section>
    </BoardScreen>
  );
}

function SystemReadings({ ready, read }: { ready: boolean; read: () => Promise<Rp2350SystemReadings | undefined> }) {
  const [samples, setSamples] = useState<SystemSample[]>([]);
  const [failed, setFailed] = useState(false);
  const readings = samples.at(-1)?.readings;
  const promptReady = useRef(ready);

  useEffect(() => {
    promptReady.current = ready;
  }, [ready]);

  useFocusEffect(useCallback(() => {
    let focused = true;
    let nextRefresh: ReturnType<typeof setTimeout> | undefined;

    async function refresh() {
      try {
        if (promptReady.current && AppState.currentState === 'active') {
          const result = await read();
          if (focused) {
            if (result) {
              const at = performance.now();
              setSamples((current) => recordSystemSample(current, result, at));
            }
            setFailed(!result);
          }
        }
      } catch {
        if (focused) setFailed(true);
      } finally {
        if (focused) nextRefresh = setTimeout(() => void refresh(), SYSTEM_REFRESH_MS);
      }
    }

    void refresh();
    return () => {
      focused = false;
      clearTimeout(nextRefresh);
    };
  }, [read]));

  const { cpuHz, freeHeapBytes, temperatureC } = readings ?? {};
  return (
    <BoardColumns>
      <Panel>
        <DataRows rows={[
          { label: 'CPU frequency', value: cpuHz === undefined ? undefined : (cpuHz / 1000000).toFixed(1) + ' MHz' },
          { label: 'Free MicroPython heap', value: freeHeapBytes === undefined ? undefined : (freeHeapBytes / 1024).toFixed(1) + ' KiB' },
          { label: 'Estimated chip temperature', value: temperatureC === undefined ? undefined : temperatureC.toFixed(1) + ' °C' },
        ]} />
        <AppText variant="caption" themeColor={failed ? 'pending' : 'textSecondary'}>
          {failed ? readings ? 'Refresh failed. Showing the last readings.' : 'No valid readings yet. Check Console → Debug.'
            : !readings && !ready ? 'Waiting for the >>> prompt. Check Console → Terminal.'
              : 'Refreshes automatically while MicroPython is idle.'}
        </AppText>
      </Panel>
      <Panel>
        <SystemHistoryChart samples={samples} />
      </Panel>
    </BoardColumns>
  );
}

function PinReadings({ ready, read }: { ready: boolean; read: (gpio: number) => Promise<Rp2350PinReading | undefined> }) {
  const styles = useStyles();
  const colors = useTheme();
  const [pin, setPin] = useState('');
  const [reading, setReading] = useState<{ gpio: number; value?: Rp2350PinReading }>();
  const [pending, setPending] = useState(false);
  const gpio = /^\d{1,2}$/.test(pin) ? Number(pin) : NaN;
  const supported = isWaveshareGpio(gpio);
  const current = reading?.gpio === gpio ? reading : undefined;
  const value = current?.value;
  return (
    <>
      <PanelTitle icon="chip" title="Waveshare RP2350-USB-A and USB-C"
        detail="Enter a GPIO number printed on the board. GP0–GP10 and GP26–GP29 are exposed." />
      <TextInput accessibilityLabel="GPIO number" value={pin} onChangeText={setPin}
        placeholder="GPIO number" placeholderTextColor={colors.textSecondary}
        maxLength={2} keyboardType="number-pad" style={styles.pinInput} />
      {pin !== '' && !supported &&
        <AppText variant="caption" themeColor="pending">This GPIO is outside the exposed pin list for these carriers.</AppText>}
      {value && <DataRows rows={[
        { label: 'GP' + gpio + ' mode', value: value.mode },
        { label: 'Input level', value: value.mode === 'input' ? value.level === 1 ? 'HIGH (1)' : 'LOW (0)' : 'Configured input required' },
      ]} />}
      <AppText variant="caption" themeColor="textSecondary">Only configured inputs show a level. Reading leaves each pin’s configuration unchanged.</AppText>
      <ReadNotice pending={pending} ready={ready} failed={!!current && !value} />
      <BoardAction label="Read pin" disabled={pending || !ready || !supported} onPress={async () => {
        setPending(true);
        setReading({ gpio, value: await read(gpio) });
        setPending(false);
      }} />
    </>
  );
}

function ReadNotice({ pending, ready, failed }: { pending: boolean; ready: boolean; failed: boolean }) {
  const message = pending ? 'Reading from MicroPython…'
    : failed ? 'No valid reading received. See Console → Debug for details.'
      : !ready ? 'Waiting for the >>> prompt. Check Console → Terminal.' : undefined;
  return message ? <AppText variant="caption" themeColor="pending" accessibilityLiveRegion="polite">{message}</AppText> : null;
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  pinInput: {
    ...Typography.body,
    minHeight: 48,
    color: colors.text,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: Radius.control,
    paddingHorizontal: Spacing.compact,
  },
}));
