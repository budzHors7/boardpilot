import type { BoardProfileId } from '../boards/board-profiles';
import usbA from '../../../firmware/rp2350/artifacts/boardpilot-waveshare-rp2350-usb-a-0.1.0.json';
import usbC from '../../../firmware/rp2350/artifacts/boardpilot-waveshare-rp2350-usb-c-0.1.0.json';
import type { FirmwareManifest } from './firmware-manifest';

export interface FirmwareCatalogEntry {
  readonly profileId: BoardProfileId;
  readonly assetName: string;
  readonly manifest: FirmwareManifest;
}

function releaseEntry(
  profileId: BoardProfileId,
  assetName: string,
  manifest: Omit<FirmwareManifest, 'boardId'> & { readonly boardId: string },
): FirmwareCatalogEntry {
  if (manifest.boardId !== profileId) throw Error(`Firmware manifest does not match ${profileId}`);
  return Object.freeze({ profileId, assetName, manifest: Object.freeze({ ...manifest, boardId: profileId }) });
}

export const FIRMWARE_CATALOG: readonly FirmwareCatalogEntry[] = Object.freeze([
  releaseEntry('waveshare.rp2350-usb-c', 'boardpilot-waveshare-rp2350-usb-c-0.1.0.uf2', usbC),
  releaseEntry('waveshare.rp2350-usb-a', 'boardpilot-waveshare-rp2350-usb-a-0.1.0.uf2', usbA),
]);
