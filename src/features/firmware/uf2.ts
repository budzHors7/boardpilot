import { getBoardProfile, type BoardProfile } from '../boards/board-profiles';
import type { FirmwareManifest } from './firmware-manifest';

const BLOCK_BYTES = 512;
const MAX_PAYLOAD_BYTES = 476;
const XIP_START = 0x10000000;
const UINT32_MAX = 0xffffffff;
const FAMILY_PRESENT = 0x00002000;
const NON_MAIN_FLASH = 0x00000001;
const FILE_CONTAINER = 0x00001000;
const E10_FAMILY = 0xe48bff57;
const E10_FLAGS = 0x0000a000;
const E10_ADDRESS = 0x10ffff00;
const E10_PAYLOAD_BYTES = 256;
const E10_PAYLOAD_OFFSET = 32;
const E10_TAG_OFFSET = E10_PAYLOAD_OFFSET + E10_PAYLOAD_BYTES;
const UF2_END_MAGIC_OFFSET = BLOCK_BYTES - 4;

export type Uf2ValidationResult =
  | {
      readonly ok: true;
      readonly blockCount: number;
      readonly payloadBytes: number;
      readonly minAddress: number;
      readonly maxAddressExclusive: number;
      readonly manifest: FirmwareManifest;
    }
  | {
      readonly ok: false;
      readonly code:
        | 'profile'
        | 'family'
        | 'file-length'
        | 'manifest-length'
        | 'manifest-version'
        | 'manifest-range'
        | 'magic'
        | 'rp2350-e10-block'
        | 'non-main-flash'
        | 'unsupported-flags'
        | 'payload'
        | 'block-count'
        | 'block-number'
        | 'address'
        | 'hash';
    };

function hasBlockMagic(view: DataView, offset: number): boolean {
  return (
    view.getUint32(offset, true) === 0x0a324655 &&
    view.getUint32(offset + 4, true) === 0x9e5d5157 &&
    view.getUint32(offset + UF2_END_MAGIC_OFFSET, true) === 0x0ab16f30
  );
}

function matchesE10Workaround(
  block: Uint8Array,
  descriptor: NonNullable<FirmwareManifest['rp2350E10Workaround']>,
): boolean {
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  return (
    descriptor?.targetAddress === E10_ADDRESS &&
    typeof descriptor.blockSha256 === 'string' &&
    hasBlockMagic(view, 0) &&
    view.getUint32(8, true) === E10_FLAGS &&
    view.getUint32(12, true) === E10_ADDRESS &&
    view.getUint32(16, true) === E10_PAYLOAD_BYTES &&
    view.getUint32(20, true) === 0 &&
    view.getUint32(24, true) === 2 &&
    view.getUint32(28, true) === E10_FAMILY &&
    block.subarray(E10_PAYLOAD_OFFSET, E10_TAG_OFFSET).every((byte) => byte === 0xef) &&
    view.getUint32(E10_TAG_OFFSET, true) === 0x9957e304 &&
    block.subarray(E10_TAG_OFFSET + 4, UF2_END_MAGIC_OFFSET).every((byte) => byte === 0) &&
    sha256Hex(block) === descriptor.blockSha256.toLowerCase()
  );
}

export function validateUf2(
  bytes: Uint8Array,
  manifest: FirmwareManifest,
  profile: BoardProfile,
): Uf2ValidationResult {
  const supported = getBoardProfile(profile.id);
  if (
    !supported ||
    manifest.boardId !== profile.id ||
    supported.flashBytes !== profile.flashBytes ||
    supported.uf2FamilyId !== profile.uf2FamilyId
  ) {
    return { ok: false, code: 'profile' };
  }
  if (manifest.uf2FamilyId !== supported.uf2FamilyId) return { ok: false, code: 'family' };
  if (bytes.byteLength === 0 || bytes.byteLength % BLOCK_BYTES !== 0) {
    return { ok: false, code: 'file-length' };
  }
  if (manifest.byteLength !== bytes.byteLength) return { ok: false, code: 'manifest-length' };
  if (typeof manifest.version !== 'string' || manifest.version.trim().length === 0) {
    return { ok: false, code: 'manifest-version' };
  }

  const flashEnd = XIP_START + supported.flashBytes;
  if (
    !Number.isInteger(manifest.minAddress) ||
    !Number.isInteger(manifest.maxAddressExclusive) ||
    manifest.minAddress < XIP_START ||
    manifest.maxAddressExclusive > flashEnd ||
    manifest.minAddress >= manifest.maxAddressExclusive
  ) {
    return { ok: false, code: 'manifest-range' };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const blockCount = bytes.byteLength / BLOCK_BYTES;
  let mainOffset = 0;
  let payloadBytes = 0;
  const workaround = manifest.rp2350E10Workaround;
  if (workaround !== undefined) {
    if (!matchesE10Workaround(bytes.subarray(0, BLOCK_BYTES), workaround)) {
      return { ok: false, code: 'rp2350-e10-block' };
    }
    mainOffset = BLOCK_BYTES;
    payloadBytes = E10_PAYLOAD_BYTES;
  }

  // Picotool numbers the E10 prefix independently from the following Arm Secure stream.
  const mainBlockCount = (view.byteLength - mainOffset) / BLOCK_BYTES;
  if (mainBlockCount === 0) return { ok: false, code: 'block-count' };
  const blockNumbers = new Set<number>();
  let minAddress = flashEnd;
  let maxAddressExclusive = XIP_START;

  for (let offset = mainOffset; offset < view.byteLength; offset += BLOCK_BYTES) {
    if (!hasBlockMagic(view, offset)) return { ok: false, code: 'magic' };

    const flags = view.getUint32(offset + 8, true);
    const family = view.getUint32(offset + 28, true);
    if (family === E10_FAMILY) return { ok: false, code: 'rp2350-e10-block' };
    if ((flags & FAMILY_PRESENT) === 0 || family !== supported.uf2FamilyId) {
      return { ok: false, code: 'family' };
    }
    if ((flags & (NON_MAIN_FLASH | FILE_CONTAINER)) !== 0) return { ok: false, code: 'non-main-flash' };
    if (flags !== FAMILY_PRESENT) return { ok: false, code: 'unsupported-flags' };

    const payloadSize = view.getUint32(offset + 16, true);
    if (payloadSize === 0 || payloadSize > MAX_PAYLOAD_BYTES) return { ok: false, code: 'payload' };
    if (view.getUint32(offset + 24, true) !== mainBlockCount) return { ok: false, code: 'block-count' };

    const blockNumber = view.getUint32(offset + 20, true);
    // Each main block contributes a distinct number from the complete declared range.
    if (blockNumber >= mainBlockCount || blockNumbers.has(blockNumber)) return { ok: false, code: 'block-number' };
    blockNumbers.add(blockNumber);

    const address = view.getUint32(offset + 12, true);
    if (address > UINT32_MAX - payloadSize) return { ok: false, code: 'address' };
    const end = address + payloadSize;
    if (address < manifest.minAddress || end > manifest.maxAddressExclusive) {
      return { ok: false, code: 'address' };
    }

    payloadBytes += payloadSize;
    minAddress = Math.min(minAddress, address);
    maxAddressExclusive = Math.max(maxAddressExclusive, end);
  }

  if (typeof manifest.sha256 !== 'string' || sha256Hex(bytes) !== manifest.sha256.toLowerCase()) {
    return { ok: false, code: 'hash' };
  }
  return { ok: true, blockCount, payloadBytes, minAddress, maxAddressExclusive, manifest };
}

// SHA-256 compression constants from FIPS 180-4, section 4.2.2.
const SHA256_ROUND = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotateRight(word: number, bits: number): number {
  return (word >>> bits) | (word << (32 - bits));
}

export function sha256Hex(bytes: Uint8Array): string {
  const state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const words = new Uint32Array(64);

  function compress(view: DataView, offset: number) {
    for (let i = 0; i < 16; i += 1) words[i] = view.getUint32(offset + 4 * i);
    for (let i = 16; i < 64; i += 1) {
      const x = words[i - 15];
      const y = words[i - 2];
      const sigma0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
      const sigma1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
      words[i] = words[i - 16] + sigma0 + words[i - 7] + sigma1;
    }

    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 64; i += 1) {
      const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choose = (e & f) ^ (~e & g);
      const temp1 = h + sum1 + choose + SHA256_ROUND[i] + words[i];
      const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = sum0 + majority;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    state[0] += a;
    state[1] += b;
    state[2] += c;
    state[3] += d;
    state[4] += e;
    state[5] += f;
    state[6] += g;
    state[7] += h;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const remainder = bytes.byteLength % 64;
  const tailOffset = bytes.byteLength - remainder;
  for (let offset = 0; offset < tailOffset; offset += 64) compress(view, offset);

  // The final eight bytes encode the original length in bits, in big-endian order.
  const tail = new Uint8Array(remainder < 56 ? 64 : 128);
  tail.set(bytes.subarray(tailOffset));
  tail[remainder] = 0x80;
  const tailView = new DataView(tail.buffer);
  const bitLength = bytes.byteLength * 8;
  tailView.setUint32(tail.byteLength - 8, Math.floor(bitLength / 0x100000000));
  tailView.setUint32(tail.byteLength - 4, bitLength);
  for (let offset = 0; offset < tail.byteLength; offset += 64) compress(tailView, offset);

  return Array.from(state, (word) => word.toString(16).padStart(8, '0')).join('');
}
