import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BoardScreen, Choices, Panel, PanelTitle, Section } from '@/components/board-ui';
import { AppText } from '@/components/ui/app-text';
import { TechnicalText } from '@/components/ui/technical-text';
import { Spacing } from '@/constants/theme';
import {
  classifyUsbDevice,
  formatUsbIdentifier,
  getUsbDeviceSubtitle,
  type UsbDeviceDescriptor,
} from '@/features/usb/usb-device';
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
  const usbDiscovery = useUsbDiscovery(selected === 'usb');

  return (
    <BoardScreen title="Devices" intro="Choose how to connect to a board.">
      <Section title="Connection method">
        <Choices label="Connection method" options={transports} value={selected} onChange={setSelected} />
        <Panel>
          <PanelTitle icon={selected} title={title} detail={detail} />
          {selected === 'usb' ? (
            <UsbDiscovery state={usbDiscovery} />
          ) : (
            <AppText accessibilityLiveRegion="polite" themeColor="pending">
              {transportDetails[selected].availability}
            </AppText>
          )}
        </Panel>
      </Section>

      <Section title="Attached peripherals">
        <Panel>
          <PanelTitle
            icon="usb"
            title="No active board session"
            detail="Peripherals are listed when a connected board reports them."
          />
        </Panel>
      </Section>
    </BoardScreen>
  );
}

function UsbDiscovery({
  state,
}: {
  state: ReturnType<typeof useUsbDiscovery>;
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
        USB devices could not be checked. Reopen this screen to retry.
      </AppText>
    );
  }

  if (state.devices.length === 0) {
    return (
      <AppText accessibilityLiveRegion="polite" themeColor="textSecondary">
        No USB devices detected. Connect the board to this phone with a USB data cable or OTG adapter.
      </AppText>
    );
  }

  return (
    <View accessibilityLiveRegion="polite" style={styles.discoveryResults}>
      <AppText variant="label" themeColor="accent">
        {state.devices.length} USB {state.devices.length === 1 ? 'device' : 'devices'} detected
      </AppText>
      {state.devices.map((device) => (
        <UsbDeviceResult key={device.deviceId} device={device} />
      ))}
      <AppText variant="caption" themeColor="textSecondary">
        USB descriptors identify vendors and adapters. Exact board models are not inferred.
      </AppText>
    </View>
  );
}

function UsbDeviceResult({ device }: { device: UsbDeviceDescriptor }) {
  return (
    <View
      accessible
      accessibilityLabel={`${classifyUsbDevice(device)}, ${formatUsbIdentifier(device)}`}
      style={styles.deviceResult}>
      <AppText variant="cardTitle">{classifyUsbDevice(device)}</AppText>
      <AppText themeColor="textSecondary">{getUsbDeviceSubtitle(device)}</AppText>
      <TechnicalText>{formatUsbIdentifier(device)}</TechnicalText>
    </View>
  );
}

const styles = StyleSheet.create({
  discoveryResults: { gap: Spacing.compact },
  deviceResult: { gap: Spacing.one },
});
