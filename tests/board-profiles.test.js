import { expect, test } from 'bun:test';

import { BOARD_PROFILES, getBoardProfile } from '../src/features/boards/board-profiles';

test('lists only the two supported Waveshare board profiles', () => {
  expect(BOARD_PROFILES.map(({ id }) => id)).toEqual([
    'waveshare.rp2350-usb-c',
    'waveshare.rp2350-usb-a',
  ]);
});

test('looks up the RP2350-USB-C profile and its native and PIO Type-C ports', () => {
  expect(getBoardProfile('waveshare.rp2350-usb-c')).toEqual({
    id: 'waveshare.rp2350-usb-c',
    displayName: 'Waveshare RP2350-USB-C',
    productUrl: 'https://www.waveshare.com/rp2350-usb-c.htm?sku=34641',
    chip: 'RP2350A',
    flashBytes: 2097152,
    uf2FamilyId: 0xE48BFF59,
    ws2812Pin: 16,
    programmingPort: 'Native Type-C port for programming and the BoardPilot CDC session',
    secondaryPort: 'PIO-USB Type-C female port, reserved for future downstream peripheral support',
  });
});

test('looks up the RP2350-USB-A profile and its native Type-C and PIO Type-A ports', () => {
  expect(getBoardProfile('waveshare.rp2350-usb-a')).toEqual({
    id: 'waveshare.rp2350-usb-a',
    displayName: 'Waveshare RP2350-USB-A',
    productUrl: 'https://www.waveshare.com/product/rp2350-usb-a.htm',
    chip: 'RP2350A',
    flashBytes: 2097152,
    uf2FamilyId: 0xE48BFF59,
    ws2812Pin: 16,
    programmingPort: 'Native Type-C port for programming and the BoardPilot CDC session',
    secondaryPort: 'PIO-USB Type-A connector, reserved for future downstream peripheral support',
  });
});
