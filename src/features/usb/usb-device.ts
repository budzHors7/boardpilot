export interface UsbInterfaceDescriptor {
  interfaceClass: number;
  interfaceSubclass: number;
}

export interface UsbDeviceDescriptor {
  deviceId: number;
  vendorId: number;
  productId: number;
  manufacturerName: string | null;
  productName: string | null;
  interfaces: UsbInterfaceDescriptor[];
}

function hex(value: number) {
  return value.toString(16).toUpperCase().padStart(4, '0');
}

export function formatUsbIdentifier(device: Pick<UsbDeviceDescriptor, 'vendorId' | 'productId'>) {
  return `VID ${hex(device.vendorId)} · PID ${hex(device.productId)}`;
}

export type UsbDeviceEvidence = 'rp2350-bootsel' | 'cdc-acm' | 'mass-storage' | 'unknown';

export function hasMicroPythonDescriptor(device: Pick<UsbDeviceDescriptor, 'manufacturerName' | 'productName'>) {
  return [device.manufacturerName, device.productName].some((name) => /\bmicropython\b/i.test(name ?? ''));
}

export function getUsbDeviceEvidence(device: UsbDeviceDescriptor): UsbDeviceEvidence {
  const hasMassStorageInterface = device.interfaces.some(
    (usbInterface) => usbInterface.interfaceClass === 8,
  );

  if (hasMassStorageInterface && device.vendorId === 0x2e8a && device.productId === 0x000f) {
    return 'rp2350-bootsel';
  }

  const hasCdcAcmControlInterface = device.interfaces.some(
    (usbInterface) => usbInterface.interfaceClass === 2 && usbInterface.interfaceSubclass === 2,
  );
  if (hasCdcAcmControlInterface) {
    return 'cdc-acm';
  }

  return hasMassStorageInterface ? 'mass-storage' : 'unknown';
}

export function classifyUsbDevice(device: UsbDeviceDescriptor) {
  const productName = device.productName?.trim();
  if (productName) {
    return productName;
  }

  if (device.vendorId === 0x303a && device.productId === 0x1001) {
    return 'Espressif USB Serial/JTAG';
  }

  if (device.vendorId === 0x2e8a) {
    return 'Raspberry Pi USB device';
  }

  if (device.vendorId === 0x10c4 && device.productId === 0xea60) {
    return 'CP210x USB-to-UART bridge';
  }

  if (getUsbDeviceEvidence(device) === 'cdc-acm') {
    return 'USB CDC serial interface';
  }

  return 'USB device';
}

export function getUsbDeviceSubtitle(device: UsbDeviceDescriptor) {
  const manufacturer = device.manufacturerName?.trim();
  const classification = classifyUsbDevice({ ...device, productName: null });

  if (manufacturer && classification !== 'USB device') {
    return `${manufacturer} · ${classification}`;
  }

  return manufacturer ?? classification;
}
