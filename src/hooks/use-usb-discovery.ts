import { createContext, useContext, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import BoardPilotUsb from '../../modules/boardpilot-usb';
import type { UsbDeviceDescriptor } from '@/features/usb/usb-device';

type UsbDiscoveryStatus = 'checking' | 'ready' | 'unsupported' | 'unavailable' | 'error';

interface UsbDiscoveryState {
  status: UsbDiscoveryStatus;
  devices: UsbDeviceDescriptor[];
}

const initialState: UsbDiscoveryState = { status: BoardPilotUsb ? 'checking' : 'unavailable', devices: [] };
export const UsbDiscoveryContext = createContext(initialState);

export function useUsbDiscovery() {
  return useContext(UsbDiscoveryContext);
}

export function useUsbInventory() {
  const [state, setState] = useState(initialState);

  useEffect(() => {
    const native = BoardPilotUsb;
    if (!native) return;
    let active = true;
    let sequence = 0;
    const refresh = () => {
      const request = ++sequence;
      void native.scan().then((result) => {
        if (active && request === sequence) {
          setState({ status: result.supported ? 'ready' : 'unsupported', devices: result.devices });
        }
      }).catch(() => {
        if (active && request === sequence) setState({ status: 'error', devices: [] });
      });
    };
    const usbSubscription = native.addListener('onUsbDevicesChanged', ({ token }) => {
      const result = native.scanForNotice(token);
      if (!active || !result) return;
      sequence++;
      setState({ status: result.supported ? 'ready' : 'unsupported', devices: result.devices });
    });
    const appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') refresh();
    });
    refresh();
    return () => {
      active = false;
      usbSubscription.remove();
      appStateSubscription.remove();
    };
  }, []);

  return state;
}
