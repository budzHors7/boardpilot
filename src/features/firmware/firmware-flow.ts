import { ProtocolError } from '../protocol/frames';
import { getUsbDeviceEvidence, type UsbDeviceDescriptor } from '../usb/usb-device';

function isRp2350Serial(device: UsbDeviceDescriptor) {
  // The pinned Pico SDK stdio USB descriptors for RP2350.
  return device.vendorId === 0x2e8a && device.productId === 0x0009 && getUsbDeviceEvidence(device) === 'cdc-acm';
}

export async function waitForFirmwarePort(
  scan: () => Promise<UsbDeviceDescriptor[]>,
  previous: UsbDeviceDescriptor[],
  wait = () => new Promise<void>((resolve) => setTimeout(resolve, 500)),
  scans = 30,
): Promise<UsbDeviceDescriptor> {
  const previousIds = new Set(previous.filter(isRp2350Serial).map((device) => device.deviceId));
  for (let i = 0; i < scans; i += 1) {
    const matches = (await scan()).filter((device) => isRp2350Serial(device) && !previousIds.has(device.deviceId));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new ProtocolError('ambiguous-board', 'Multiple new RP2350 USB serial devices appeared. Leave only the updated board connected.');
    }
    if (i + 1 < scans) await wait();
  }
  throw new ProtocolError('no-board', 'The board did not return as USB serial. Check the native USB port, then retry or enter BOOTSEL again.');
}
