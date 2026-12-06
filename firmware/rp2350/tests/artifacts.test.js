import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'bun:test';

import { getBoardProfile } from '../../../src/features/boards/board-profiles';
import * as catalog from '../../../src/features/firmware/firmware-catalog';
import { validateUf2 } from '../../../src/features/firmware/uf2';

const artifacts = new URL('../artifacts/', import.meta.url);
const androidAssets = new URL('../../../modules/boardpilot-usb/android/src/main/assets/firmware/', import.meta.url);
const workaround = {
  targetAddress: 0x10ffff00,
  blockSha256: 'beba6c28ea1a9d1bb050c7870c039077e6b5a2a0d77d3b4d2d9c2b52bc5c585f',
};

function readRelease(suffix) {
  const stem = `boardpilot-waveshare-rp2350-${suffix}-0.1.0`;
  const image = readFileSync(new URL(`${stem}.uf2`, artifacts));
  const manifestBytes = readFileSync(new URL(`${stem}.json`, artifacts));
  return { stem, image, manifestBytes, manifest: JSON.parse(manifestBytes.toString('utf8')) };
}

test.each(['usb-c', 'usb-a'])('validates the released %s firmware and its Android asset copies', (suffix) => {
  const { stem, image, manifestBytes, manifest } = readRelease(suffix);
  const boardId = `waveshare.rp2350-${suffix}`;
  const profile = getBoardProfile(boardId);
  expect(manifest).toEqual({
    boardId,
    version: '0.1.0',
    byteLength: image.length,
    sha256: createHash('sha256').update(image).digest('hex'),
    uf2FamilyId: 0xe48bff59,
    minAddress: 0x10000000,
    maxAddressExclusive: 0x10200000,
    rp2350E10Workaround: workaround,
  });
  const result = validateUf2(image, manifest, profile);
  expect(result).toMatchObject({ ok: true, minAddress: 0x10000000 });
  expect(result.maxAddressExclusive).toBeLessThanOrEqual(0x10200000);
  expect(readFileSync(new URL(`${stem}.uf2`, androidAssets)).equals(image)).toBe(true);
  expect(readFileSync(new URL(`${stem}.json`, androidAssets)).equals(manifestBytes)).toBe(true);
});

test('releases distinct firmware images for the two board IDs', () => {
  expect(readRelease('usb-c').manifest.sha256).not.toBe(readRelease('usb-a').manifest.sha256);
});

test('maps each supported profile to its exact bundled UF2 and release manifest', () => {
  expect(catalog.FIRMWARE_CATALOG).toEqual(['usb-c', 'usb-a'].map((suffix) => {
    const { stem, manifest } = readRelease(suffix);
    return { profileId: `waveshare.rp2350-${suffix}`, assetName: `${stem}.uf2`, manifest };
  }));
});
