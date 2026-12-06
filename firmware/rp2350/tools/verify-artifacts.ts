/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { BOARD_PROFILES } from '../../../src/features/boards/board-profiles';
import type { FirmwareCatalogEntry } from '../../../src/features/firmware/firmware-catalog';
import type { FirmwareManifest } from '../../../src/features/firmware/firmware-manifest';
import { sha256Hex, validateUf2 } from '../../../src/features/firmware/uf2';
import { releasePublication, withPublicationLock } from './release-publication';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const build = join(root, '.build');
const artifacts = resolve(root, 'artifacts');
const assets = resolve(root, '../../modules/boardpilot-usb/android/src/main/assets/firmware');
const E10_WORKAROUND = {
  targetAddress: 285212416,
  blockSha256: 'beba6c28ea1a9d1bb050c7870c039077e6b5a2a0d77d3b4d2d9c2b52bc5c585f',
} satisfies NonNullable<FirmwareManifest['rp2350E10Workaround']>;
const BLOCK_BYTES = 512;

function readCandidates(): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(join(build, 'release-candidates.json'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw Error('No complete firmware build is available. Run build.ps1 first.', { cause: error });
    }
    throw error;
  }
}

function collectRelease(publish: boolean) {
  const files = new Map<string, Buffer>();
  const catalog: FirmwareCatalogEntry[] = [];
  const hashes = new Set<string>();
  const candidates = publish ? readCandidates() : undefined;
  for (const profile of BOARD_PROFILES) {
    const suffix = profile.id.slice('waveshare.rp2350-'.length);
    const stem = `boardpilot-waveshare-rp2350-${suffix}-0.1.0`;
    const imageName = `${stem}.uf2`;
    const manifestName = `${stem}.json`;
    const candidate = candidates?.[suffix];
    if (publish && typeof candidate !== 'string') throw Error(`Incomplete firmware build snapshot: ${profile.id}`);
    const bytes = typeof candidate === 'string' ? Buffer.from(candidate, 'base64') : readFileSync(join(artifacts, imageName));
    const expected: FirmwareManifest = {
      boardId: profile.id,
      version: '0.1.0',
      byteLength: bytes.length,
      sha256: sha256Hex(bytes),
      uf2FamilyId: profile.uf2FamilyId,
      minAddress: 0x10000000,
      maxAddressExclusive: 0x10000000 + profile.flashBytes,
      rp2350E10Workaround: E10_WORKAROUND,
    };
    const manifestBytes = publish
      ? Buffer.from(JSON.stringify(expected, null, 2) + '\n')
      : readFileSync(join(artifacts, manifestName));
    const manifest = JSON.parse(manifestBytes.toString('utf8')) as FirmwareManifest;
    if (!isDeepStrictEqual(manifest, expected)) throw Error(`${manifestName}: release manifest mismatch`);
    const verified = validateUf2(bytes, manifest, profile);
    if (!verified.ok) throw Error(`${imageName}: ${verified.code}`);

    // The validated E10 prefix targets an absolute address outside the main flash window.
    const payload = Buffer.alloc(profile.flashBytes, 0xff);
    for (let offset = manifest.rp2350E10Workaround ? BLOCK_BYTES : 0; offset < bytes.length; offset += BLOCK_BYTES) {
      const address = bytes.readUInt32LE(offset + 12) - manifest.minAddress;
      const size = bytes.readUInt32LE(offset + 16);
      bytes.copy(payload, address, offset + 32, offset + 32 + size);
    }
    if (!payload.includes(`"boardId":"${profile.id}"`) ||
        BOARD_PROFILES.some((p) => p.id !== profile.id && payload.includes(p.id))) {
      throw Error(`${imageName}: compiled profile mismatch`);
    }
    if (hashes.has(expected.sha256)) throw Error('Profile images have identical hashes');
    hashes.add(expected.sha256);
    files.set(imageName, bytes);
    files.set(manifestName, manifestBytes);
    catalog.push({ profileId: profile.id, assetName: imageName, manifest });
    console.log(`${imageName} ${bytes.length} bytes, SHA-256 ${manifest.sha256}, family 0x${manifest.uf2FamilyId.toString(16)}, writes [0x${verified.minAddress.toString(16)}, 0x${verified.maxAddressExclusive.toString(16)})`);
  }
  return { files, catalog };
}

await withPublicationLock(root, async () => {
  const release = releasePublication(build, { artifacts, assets });
  release.recover();
  const publish = process.argv.includes('--package');
  const { files, catalog } = collectRelease(publish);

  function verifyCopies(directory: string) {
    for (const [name, content] of files) {
      const path = join(directory, name);
      if (!readFileSync(path).equals(content)) throw Error(`Copy mismatch: ${path}`);
    }
  }

  async function verifyCatalog() {
    // The catalog imports live manifests. Load it only after recovery or installation.
    const { FIRMWARE_CATALOG } = await import('../../../src/features/firmware/firmware-catalog');
    if (!isDeepStrictEqual(FIRMWARE_CATALOG, catalog)) throw Error('Firmware release catalog mismatch');
  }

  if (publish) await release.publish(files, verifyCopies, verifyCatalog);
  else {
    verifyCopies(assets);
    await verifyCatalog();
  }
});
