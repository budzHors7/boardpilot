import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BoardAction, BoardColumns, BoardScreen, Choices, Panel, PanelTitle, Section } from '@/components/board-ui';
import { MicroPythonDetailsAction } from '@/components/micropython-details-action';
import { AppText } from '@/components/ui/app-text';
import { TechnicalText } from '@/components/ui/technical-text';
import { Spacing } from '@/constants/theme';
import { getBoardProfile } from '@/features/boards/board-profiles';
import {
  classifyUsbDevice,
  formatUsbIdentifier,
  getUsbDeviceEvidence,
  getUsbDeviceSubtitle,
  hasMicroPythonDescriptor,
  type UsbDeviceDescriptor,
} from '@/features/usb/usb-device';
import { useBoardSession, useSerialTraffic } from '@/hooks/use-board-session';
import { useUsbDiscovery } from '@/hooks/use-usb-discovery';

const transports = [
  { value: 'usb', label: 'USB' },
  { value: 'bluetooth', label: 'Bluetooth' },
  { value: 'wifi', label: 'Wi-Fi' },
] as const;

type Transport = (typeof transports)[number]['value'];

const transportDetails = {
  usb: {
    title: 'USB devices',
    detail: 'Detect attached boards and USB-to-UART adapters.',
  },
  bluetooth: {
    title: 'Bluetooth Low Energy',
    detail: 'A nearby wireless connection for boards that advertise a compatible BLE service.',
    availability: 'Bluetooth discovery is unavailable in this build.',
  },
  wifi: {
    title: 'Local Wi-Fi',
    detail: 'A local network connection for boards running compatible firmware.',
    availability: 'Wi-Fi discovery is unavailable in this build.',
  },
} as const;

export default function DevicesScreen() {
  const [selected, setSelected] = useState<Transport>('usb');
  const { title, detail } = transportDetails[selected];
  const usbDiscovery = useUsbDiscovery();
  const { state: session, connect, monitorSerial, disconnect } = useBoardSession();
  const canConnect = session.status === 'disconnected' || session.status === 'recovery' ||
    (session.status === 'error' && session.reason !== 'close-timeout');

  return (
    <BoardScreen title="Devices" intro="Choose how to connect to a board.">
      <BoardColumns>
        <Section title="Connection method">
          <Choices label="Connection method" options={transports} value={selected} onChange={setSelected} />
          <Panel>
            <PanelTitle icon={selected} title={title} detail={detail} />
            {selected === 'usb' ? (
              <UsbDiscovery state={usbDiscovery} onConnect={canConnect ? (id) => void connect(id) : undefined}
                onMonitor={canConnect ? (id) => {
                  void monitorSerial(id);
                  router.navigate({ pathname: '/console', params: { view: 'terminal' } });
                } : undefined} />
            ) : (
              <AppText accessibilityLiveRegion="polite" themeColor="pending">
                {transportDetails[selected].availability}
              </AppText>
            )}
          </Panel>
        </Section>
        <>
          <Section title="Board session">
            <Panel>
              {session.status === 'ready' ? (
                <>
                  <PanelTitle icon="chip" title={getBoardProfile(session.identity.boardId)?.displayName ?? session.identity.boardId}
                    detail={session.identity.chip + ' · USB CDC'} />
                  <TechnicalText>{'Firmware ' + session.identity.firmware}</TechnicalText>
                  <TechnicalText>{'Revision ' + (session.identity.boardRevision ?? 'Unknown')}</TechnicalText>
                  <TechnicalText>{session.identity.boardId}</TechnicalText>
                  <TechnicalText>{formatUsbIdentifier(session.connection)}</TechnicalText>
                  <BoardAction label="Disconnect" onPress={() => void disconnect()} />
                </>
              ) : session.status === 'monitoring' ? (
                <>
                  <PanelTitle icon="usb" title={session.microPython?.machine ?? 'USB serial open'} detail={session.microPython
                    ? 'Reported by MicroPython over USB CDC.'
                    : session.verificationFailure
                    ? sessionIssue(session.verificationFailure)
                    : 'Serial monitoring is active.'} />
                  {session.microPython && <TechnicalText>{'MicroPython ' + session.microPython.version}</TechnicalText>}
                  {session.verificationFailure && !session.microPython && <ConnectionFailure />}
                  <MicroPythonDetailsAction />
                  <BoardAction label="Disconnect" onPress={() => void disconnect()} />
                </>
              ) : session.status === 'error' || session.status === 'recovery' ? (
                <>
                  <PanelTitle icon="usb" title="Board session unavailable" detail={sessionIssue(session.reason)} />
                  <ConnectionFailure />
                  {session.reason === 'close-timeout' && <BoardAction label="Retry disconnect" onPress={() => void disconnect()} />}
                </>
              ) : (
                <PanelTitle icon="usb" title="No active board session"
                  detail="Connect to a detected USB device to read its board and firmware details." />
              )}
            </Panel>
          </Section>
          <Section title="Attached peripherals">
            <Panel>
              <PanelTitle icon="usb" title="No peripherals reported"
                detail="Peripherals appear here when a connected board reports them." />
            </Panel>
          </Section>
        </>
      </BoardColumns>
    </BoardScreen>
  );
}

function UsbDiscovery({
  state,
  onConnect,
  onMonitor,
}: {
  state: ReturnType<typeof useUsbDiscovery>;
  onConnect?: (deviceId: number) => void;
  onMonitor?: (deviceId: number) => void;
}) {
  if (state.status === 'checking') {
    return (
      <AppText accessibilityLiveRegion="polite" themeColor="pending">
        Checking Android USB host…
      </AppText>
    );
  }

  if (state.status === 'unsupported') {
    return (
      <AppText accessibilityLiveRegion="polite" themeColor="pending">
        Android USB host mode is unavailable on this device.
      </AppText>
    );
  }

  if (state.status === 'unavailable') {
    return (
      <AppText accessibilityLiveRegion="polite" themeColor="pending">
        USB detection requires the Android development or release app.
      </AppText>
    );
  }

  if (state.status === 'error') {
    return (
      <AppText accessibilityLiveRegion="polite" themeColor="pending">
        USB devices could not be checked. Reconnect the USB device to retry.
      </AppText>
    );
  }

  if (state.devices.length === 0) {
    return (
      <AppText accessibilityLiveRegion="polite" themeColor="textSecondary">
        No USB devices detected. Connect the board to this Android device with a USB data cable or OTG adapter.
      </AppText>
    );
  }

  return (
    <View accessibilityLiveRegion="polite" style={styles.discoveryResults}>
      <AppText variant="label" themeColor="accent">
        {state.devices.length} USB {state.devices.length === 1 ? 'device' : 'devices'} detected
      </AppText>
      {state.devices.map((device) => (
        <UsbDeviceResult key={device.deviceId} device={device} onConnect={onConnect} onMonitor={onMonitor} />
      ))}
      <AppText variant="caption" themeColor="textSecondary">
        USB descriptors identify vendors and adapters. Exact board models are not inferred.
      </AppText>
    </View>
  );
}

function UsbDeviceResult({ device, onConnect, onMonitor }: {
  device: UsbDeviceDescriptor;
  onConnect?: (deviceId: number) => void;
  onMonitor?: (deviceId: number) => void;
}) {
  const evidence = getUsbDeviceEvidence(device);
  const { state } = useBoardSession();
  const runtime = state.status === 'monitoring' && state.deviceId === device.deviceId ? state.microPython : undefined;
  return (
    <View style={styles.deviceResult}>
      <AppText variant="cardTitle">{classifyUsbDevice(device)}</AppText>
      <AppText themeColor="textSecondary">{getUsbDeviceSubtitle(device)}</AppText>
      <TechnicalText>{formatUsbIdentifier(device)}</TechnicalText>
      {runtime && <TechnicalText>{'MicroPython ' + runtime.version}</TechnicalText>}
      {!runtime && hasMicroPythonDescriptor(device) && <TechnicalText>MicroPython · Version unknown</TechnicalText>}
      {evidence === 'cdc-acm' && onConnect &&
        <BoardAction label="Connect" onPress={() => onConnect(device.deviceId)} />}
      {evidence === 'cdc-acm' && onMonitor &&
        <BoardAction label="Monitor serial" onPress={() => onMonitor(device.deviceId)} />}
      {evidence === 'rp2350-bootsel' &&
        <AppText variant="caption" themeColor="textSecondary">BOOTSEL mode. Open Firmware to prepare the board.</AppText>}
    </View>
  );
}

function ConnectionFailure() {
  const { traffic } = useSerialTraffic();
  const last = [...traffic.debug].reverse().find((row) => row.level === 'error');
  return (
    <>
      {last && <TechnicalText selectable themeColor="pending">{last.code ?? last.stage}{' · '}{last.text}</TechnicalText>}
      <BoardAction label="Open debug log" onPress={() => router.navigate({ pathname: '/console', params: { view: 'debug' } })} />
    </>
  );
}

function sessionIssue(reason: string) {
  switch (reason) {
    case 'permission-denied': return 'Android USB access was denied. Tap Connect to try again.';
    case 'device-unavailable': return 'The USB device changed or became unavailable. Reconnect it and try again.';
    case 'identity': return 'This device did not report the expected BoardPilot board identity.';
    case 'serial-only-firmware': return 'The board sent serial text without a BoardPilot reply. Read the output in Console, or install BoardPilot firmware to verify the model and version.';
    case 'firmware-status': return 'The board reported conflicting firmware details. Open the debug log to see which check failed.';
    case 'timeout': return 'The device did not answer the BoardPilot handshake. Check that it is running BoardPilot firmware.';
    case 'close-timeout': return 'Android is still closing the USB session. Retry disconnect or unplug the board.';
    default: return 'Check the USB connection and reconnect the board.';
  }
}

const styles = StyleSheet.create({
  discoveryResults: { gap: Spacing.compact },
  deviceResult: { gap: Spacing.one },
});
