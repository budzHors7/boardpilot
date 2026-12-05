import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';

import BoardPilotUsb from '../../modules/boardpilot-usb';
import type { UsbDeviceDescriptor } from '@/features/usb/usb-device';

type UsbDiscoveryStatus = 'checking' | 'ready' | 'unsupported' | 'unavailable' | 'error';

interface UsbDiscoveryState {
  status: UsbDiscoveryStatus;
  devices: UsbDeviceDescriptor[];
}

const initialState: UsbDiscoveryState = { status: 'checking', devices: [] };

export function useUsbDiscovery(enabled: boolean) {
  const [state, setState] = useState(initialState);
  const focused = useRef(false);
  const requestSequence = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestSequence.current;

    if (!BoardPilotUsb) {
      if (focused.current) {
        setState({ status: 'unavailable', devices: [] });
      }
      return;
    }

    if (focused.current) {
      setState((current) => ({ ...current, status: 'checking' }));
    }

    try {
      const result = await BoardPilotUsb.scan();
      if (!focused.current || request !== requestSequence.current) {
        return;
      }

      setState({
        status: result.supported ? 'ready' : 'unsupported',
        devices: result.devices,
      });
    } catch {
      if (focused.current && request === requestSequence.current) {
        setState({ status: 'error', devices: [] });
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!enabled) {
        return undefined;
      }

      focused.current = true;
      const usbSubscription = BoardPilotUsb?.addListener('onUsbDevicesChanged', () => {
        void refresh();
      });
      const appStateSubscription = AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active') {
          void refresh();
        }
      });

      void refresh();

      return () => {
        focused.current = false;
        requestSequence.current += 1;
        usbSubscription?.remove();
        appStateSubscription.remove();
      };
    }, [enabled, refresh]),
  );

  return state;
}
