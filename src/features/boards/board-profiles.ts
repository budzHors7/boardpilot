export type BoardProfileId = 'waveshare.rp2350-usb-c' | 'waveshare.rp2350-usb-a';

export interface BoardProfile {
  readonly id: BoardProfileId;
  readonly displayName: string;
  readonly productUrl: `https://www.waveshare.com/${string}`;
  readonly chip: 'RP2350A';
  readonly flashBytes: number;
  readonly uf2FamilyId: number;
  readonly ws2812Pin: number;
  readonly programmingPort: string;
  readonly secondaryPort: string;
}

const commonProfile = {
  chip: 'RP2350A',
  flashBytes: 2097152,
  uf2FamilyId: 0xE48BFF59,
  ws2812Pin: 16,
  programmingPort: 'Native Type-C port for programming and the BoardPilot CDC session',
} as const;

const usbCProfile: BoardProfile = Object.freeze({
  ...commonProfile,
  id: 'waveshare.rp2350-usb-c',
  displayName: 'Waveshare RP2350-USB-C',
  productUrl: 'https://www.waveshare.com/rp2350-usb-c.htm?sku=34641',
  secondaryPort: 'PIO-USB Type-C female port, reserved for future downstream peripheral support',
});

const usbAProfile: BoardProfile = Object.freeze({
  ...commonProfile,
  id: 'waveshare.rp2350-usb-a',
  displayName: 'Waveshare RP2350-USB-A',
  productUrl: 'https://www.waveshare.com/product/rp2350-usb-a.htm',
  secondaryPort: 'PIO-USB Type-A connector, reserved for future downstream peripheral support',
});

export const BOARD_PROFILES: readonly BoardProfile[] = Object.freeze([usbCProfile, usbAProfile]);

export function getBoardProfile(id: BoardProfileId): BoardProfile | undefined {
  return BOARD_PROFILES.find((profile) => profile.id === id);
}
