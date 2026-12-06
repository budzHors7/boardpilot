import { expect, test } from 'bun:test';

import { classifyUsbDevice, formatUsbIdentifier, getUsbDeviceEvidence } from '../src/features/usb/usb-device';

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

test('recognizes RP2350 BOOTSEL evidence from VID, PID, and a mass-storage interface', () => {
  const device = descriptor({
    vendorId: 0x2e8a,
    productId: 0x000f,
    productName: 'RP2350 Boot',
    interfaces: [
      { interfaceClass: 0xff, interfaceSubclass: 0 },
      { interfaceClass: 8, interfaceSubclass: 6 },
    ],
  });

  expect(getUsbDeviceEvidence(device)).toBe('rp2350-bootsel');
  expect(classifyUsbDevice(device)).toBe('RP2350 Boot');
});

test('reports CDC ACM compatibility even when a Raspberry Pi vendor descriptor is present', () => {
  expect(getUsbDeviceEvidence(descriptor({
    vendorId: 0x2e8a,
    productId: 0x0009,
    interfaces: [
      { interfaceClass: 2, interfaceSubclass: 2 },
      { interfaceClass: 10, interfaceSubclass: 0 },
    ],
  }))).toBe('cdc-acm');
});

test('reports generic mass storage when the BOOTSEL VID or PID differs', () => {
  const interfaces = [{ interfaceClass: 8, interfaceSubclass: 6 }];

  expect(getUsbDeviceEvidence(descriptor({
    vendorId: 0x2e8a,
    productId: 0x0003,
    interfaces,
  }))).toBe('mass-storage');
  expect(getUsbDeviceEvidence(descriptor({
    vendorId: 0x1234,
    productId: 0x000f,
    interfaces,
  }))).toBe('mass-storage');
});

test('requires an interface for BOOTSEL or CDC ACM evidence', () => {
  expect(getUsbDeviceEvidence(descriptor({
    vendorId: 0x2e8a,
    productId: 0x000f,
  }))).toBe('unknown');
  expect(getUsbDeviceEvidence(descriptor({
    productName: 'RP2350 Boot',
    manufacturerName: 'Raspberry Pi',
    interfaces: [{ interfaceClass: 2, interfaceSubclass: 6 }],
  }))).toBe('unknown');
});
