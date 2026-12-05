import { expect, test } from 'bun:test';

import { classifyUsbDevice, formatUsbIdentifier } from '../src/features/usb/usb-device';

const descriptor = (overrides) => ({
  deviceId: 1,
  vendorId: 0,
  productId: 0,
  manufacturerName: null,
  productName: null,
  interfaces: [],
  ...overrides,
});

test('formats stable, zero-padded USB identifiers', () => {
  expect(formatUsbIdentifier(descriptor({ vendorId: 0x2e8a, productId: 0x000f })))
    .toBe('VID 2E8A · PID 000F');
});

test('recognizes vendor and bridge evidence without guessing an exact board model', () => {
  expect(classifyUsbDevice(descriptor({ vendorId: 0x303a, productId: 0x1001 })))
    .toBe('Espressif USB Serial/JTAG');
  expect(classifyUsbDevice(descriptor({ vendorId: 0x2e8a, productId: 0x000f })))
    .toBe('Raspberry Pi USB device');
  expect(classifyUsbDevice(descriptor({ vendorId: 0x10c4, productId: 0xea60 })))
    .toBe('CP210x USB-to-UART bridge');
});

test('distinguishes a CDC ACM control interface from unrelated USB classes', () => {
  expect(classifyUsbDevice(descriptor({
    interfaces: [{ interfaceClass: 2, interfaceSubclass: 2 }],
  }))).toBe('USB CDC serial interface');

  expect(classifyUsbDevice(descriptor({
    interfaces: [{ interfaceClass: 2, interfaceSubclass: 6 }],
  }))).toBe('USB device');
});

test('prefers a trimmed product descriptor as the display name', () => {
  expect(classifyUsbDevice(descriptor({
    productName: '  USB JTAG/serial debug unit  ',
    vendorId: 0x303a,
    productId: 0x1001,
  }))).toBe('USB JTAG/serial debug unit');
});
