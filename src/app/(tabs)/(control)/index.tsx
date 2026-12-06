import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { BoardAction, BoardColumns, BoardMark, BoardScreen, DataRows, DevicesLink, Panel, Section } from '@/components/board-ui';
import { MicroPythonDetailsAction } from '@/components/micropython-details-action';
import { AppText } from '@/components/ui/app-text';
import { Radius, Spacing } from '@/constants/theme';
import { createThemedStyles } from '@/hooks/use-theme';
import { classifyUsbDevice } from '@/features/usb/usb-device';
import { studioEnabled } from '@/features/studio/studio-enabled';
import { useBoardReadout } from '@/hooks/use-board-readout';

export default function ControlScreen() {
  const styles = useStyles();
  const { identity, state, microPython, model, device, usbAttached, firmware, version } = useBoardReadout();
  const serialOpen = state.status === 'monitoring';
  const verifying = state.status === 'identifying';
  const hasPort = !!identity || serialOpen || verifying;
  const title = model ?? (serialOpen ? 'USB serial open' : verifying ? 'Verifying board'
    : usbAttached ? 'USB device detected' : 'No board connected');
  const detail = identity ? 'Verified over USB CDC.' : microPython ? 'Reported by MicroPython over USB CDC.'
    : serialOpen ? 'Read serial output in Console.' : verifying ? 'Checking the board over USB.'
      : usbAttached ? 'Open Devices to see the attached hardware and available connection actions.'
        : 'Choose a connection method in Devices to get started.';
  return (
    <BoardScreen title="Control" intro="Manage the capabilities of your connected board.">
      <Panel tone="accent">
        <View style={styles.hero}>
          <View style={styles.heroMark}><BoardMark size={64} /></View>
          <View style={styles.heroCopy}>
            <AppText variant="sectionTitle">{title}</AppText>
            <AppText themeColor="textSecondary">{detail}</AppText>
          </View>
        </View>
        <DevicesLink />
      </Panel>

      <BoardColumns>
        <Section title="Board session">
          <Panel>
            <DataRows rows={[
              { label: 'Board model', value: model },
              { label: 'Transport', value: hasPort ? 'USB CDC' : undefined },
              { label: 'Firmware', value: firmware },
              { label: 'Firmware version', value: version },
              { label: 'USB device', value: device ? classifyUsbDevice(device) : undefined },
            ]} />
            <MicroPythonDetailsAction />
          </Panel>
        </Section>
        <>
          {studioEnabled && <Section title="Studio">
            <Panel>
              <AppText themeColor="textSecondary">Write MicroPython or start a firmware project.</AppText>
              <BoardAction label="Open Studio" onPress={() => router.push('/studio')} />
            </Panel>
          </Section>}

          <Section title="Board controls">
            <AppText themeColor="textSecondary">
              Controls appear when a connected board reports what it supports.
            </AppText>
          </Section>
        </>
      </BoardColumns>
    </BoardScreen>
  );
}

const useStyles = createThemedStyles((colors) => StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: Spacing.compact },
  heroMark: {
    backgroundColor: colors.terminal,
    borderRadius: Radius.control,
  },
  heroCopy: { flex: 1, gap: Spacing.one },
}));
