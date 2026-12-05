import { requireOptionalNativeModule, type NativeModule } from 'expo';

import type { UsbDeviceDescriptor } from '../../../src/features/usb/usb-device';

export interface UsbScanResult {
  supported: boolean;
  devices: UsbDeviceDescriptor[];
}

type BoardPilotUsbEvents = {
  onUsbDevicesChanged: () => void;
};

declare class BoardPilotUsbNativeModule extends NativeModule<BoardPilotUsbEvents> {
  scan(): Promise<UsbScanResult>;
}

export default requireOptionalNativeModule<BoardPilotUsbNativeModule>('BoardPilotUsb');
