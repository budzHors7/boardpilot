import { createHash } from 'node:crypto';

import { expect, test } from 'bun:test';

import { getBoardProfile } from '../src/features/boards/board-profiles';
import { sha256Hex, validateUf2 } from '../src/features/firmware/uf2';

const profile = getBoardProfile('waveshare.rp2350-usb-c');

function twoBlockUf2() {
  const bytes = new Uint8Array(1024);
  const view = new DataView(bytes.buffer);
  for (let block = 0; block < 2; block += 1) {
    const offset = block * 512;
    view.setUint32(offset, 0x0a324655, true);
    view.setUint32(offset + 4, 0x9e5d5157, true);
    view.setUint32(offset + 8, 0x00002000, true);
    view.setUint32(offset + 12, 0x10000000 + block * 256, true);
    view.setUint32(offset + 16, 256, true);
    view.setUint32(offset + 20, block, true);
    view.setUint32(offset + 24, 2, true);
    view.setUint32(offset + 28, 0xe48bff59, true);
    bytes.fill(block + 1, offset + 32, offset + 288);
    view.setUint32(offset + 508, 0x0ab16f30, true);
  }
  return bytes;
}

function manifestFor(bytes, overrides = {}) {
  return {
    boardId: 'waveshare.rp2350-usb-c',
    version: '0.1.0',
    byteLength: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    uf2FamilyId: 0xe48bff59,
    minAddress: 0x10000000,
    maxAddressExclusive: 0x10200000,
    ...overrides,
  };
}

function uf2WithE10Workaround() {
  const bytes = new Uint8Array(1536);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x0a324655, true);
  view.setUint32(4, 0x9e5d5157, true);
  view.setUint32(8, 0x0000a000, true);
  view.setUint32(12, 0x10ffff00, true);
  view.setUint32(16, 256, true);
  view.setUint32(24, 2, true);
  view.setUint32(28, 0xe48bff57, true);
  bytes.fill(0xef, 32, 288);
  view.setUint32(288, 0x9957e304, true);
  view.setUint32(508, 0x0ab16f30, true);
  bytes.set(twoBlockUf2(), 512);
  return bytes;
}

function manifestWithE10Workaround(bytes, overrides = {}) {
  return manifestFor(bytes, {
    rp2350E10Workaround: {
      targetAddress: 0x10ffff00,
      blockSha256: createHash('sha256').update(bytes.subarray(0, 512)).digest('hex'),
      ...overrides,
    },
  });
}

test('accepts the official manifested E10 workaround and reports only main flash addresses', () => {
  const bytes = uf2WithE10Workaround();
  const manifest = manifestWithE10Workaround(bytes, {
    blockSha256: 'beba6c28ea1a9d1bb050c7870c039077e6b5a2a0d77d3b4d2d9c2b52bc5c585f',
  });

  expect(validateUf2(bytes, manifest, profile)).toEqual({
    ok: true,
    blockCount: 3,
    payloadBytes: 768,
    minAddress: 0x10000000,
    maxAddressExclusive: 0x10000200,
    manifest,
  });
});

test('accepts a one-block main stream with independent numbering after the E10 workaround', () => {
  const bytes = uf2WithE10Workaround().subarray(0, 1024);
  new DataView(bytes.buffer).setUint32(512 + 24, 1, true);

  expect(validateUf2(bytes, manifestWithE10Workaround(bytes), profile)).toMatchObject({
    ok: true,
    blockCount: 2,
    payloadBytes: 512,
    maxAddressExclusive: 0x10000100,
  });
});

test('rejects an E10 workaround without the manifest descriptor', () => {
  const bytes = uf2WithE10Workaround();
  expect(validateUf2(bytes, manifestFor(bytes), profile)).toEqual({ ok: false, code: 'rp2350-e10-block' });
});

test('rejects a manifest-required E10 workaround missing from the file', () => {
  const bytes = twoBlockUf2();
  expect(validateUf2(bytes, manifestWithE10Workaround(bytes), profile)).toEqual({ ok: false, code: 'rp2350-e10-block' });
});

test.each([
  ['hash', { blockSha256: '0'.repeat(64) }],
  ['target address', { targetAddress: 0x10fffe00 }],
])('rejects an E10 workaround descriptor with a wrong %s', (_name, overrides) => {
  const bytes = uf2WithE10Workaround();
  expect(validateUf2(bytes, manifestWithE10Workaround(bytes, overrides), profile)).toEqual({ ok: false, code: 'rp2350-e10-block' });
});

test.each([
  ['family', 28, 0xe48bff56],
  ['flags', 8, 0x0000e000],
  ['target address', 12, 0x10fffe00],
  ['payload size', 16, 255],
  ['block number', 20, 1],
  ['block count', 24, 3],
  ['payload bytes', 284, 0xeeeeeeee],
  ['extension tag', 288, 0x9957e300],
  ['padding', 504, 0xff000000],
  ['final magic', 508, 0],
])('rejects an E10 workaround with wrong %s and matching hashes', (_name, offset, value) => {
  const bytes = uf2WithE10Workaround();
  new DataView(bytes.buffer).setUint32(offset, value, true);

  expect(validateUf2(bytes, manifestWithE10Workaround(bytes), profile)).toEqual({ ok: false, code: 'rp2350-e10-block' });
});

test('rejects an exact E10 workaround moved after the first physical block', () => {
  const bytes = uf2WithE10Workaround();
  const first = bytes.slice(0, 512);
  bytes.copyWithin(0, 512, 1024);
  bytes.set(first, 512);
  const manifest = manifestWithE10Workaround(bytes, {
    blockSha256: createHash('sha256').update(first).digest('hex'),
  });

  expect(validateUf2(bytes, manifest, profile)).toEqual({ ok: false, code: 'rp2350-e10-block' });
});

test('rejects a second exact E10 workaround with matching hashes', () => {
  const first = uf2WithE10Workaround().subarray(0, 512);
  const bytes = new Uint8Array(2048);
  bytes.set(first);
  bytes.set(first, 512);
  bytes.set(twoBlockUf2(), 1024);

  expect(validateUf2(bytes, manifestWithE10Workaround(bytes), profile)).toEqual({ ok: false, code: 'rp2350-e10-block' });
});

test('rejects a main block with an unknown flag after the E10 workaround', () => {
  const bytes = uf2WithE10Workaround();
  new DataView(bytes.buffer).setUint32(512 + 8, 0x00002002, true);

  expect(validateUf2(bytes, manifestWithE10Workaround(bytes), profile)).toEqual({ ok: false, code: 'unsupported-flags' });
});

test('rejects a missing main block after the E10 workaround', () => {
  const bytes = uf2WithE10Workaround().subarray(0, 1024);
  expect(validateUf2(bytes, manifestWithE10Workaround(bytes), profile)).toEqual({ ok: false, code: 'block-count' });
});

test('rejects a duplicate main block number after the E10 workaround', () => {
  const bytes = uf2WithE10Workaround();
  new DataView(bytes.buffer).setUint32(1024 + 20, 0, true);

  expect(validateUf2(bytes, manifestWithE10Workaround(bytes), profile)).toEqual({ ok: false, code: 'block-number' });
});

test('returns counts, actual write range, and manifest identity for a complete file', () => {
  const bytes = twoBlockUf2();
  const manifest = manifestFor(bytes);
  const result = validateUf2(bytes, manifest, profile);

  expect(result).toEqual({
    ok: true,
    blockCount: 2,
    payloadBytes: 512,
    minAddress: 0x10000000,
    maxAddressExclusive: 0x10000200,
    manifest,
  });
  expect(result.manifest).toBe(manifest);
});

test('accepts a complete block set in reverse file order and reads only the supplied byte view', () => {
  const bytes = twoBlockUf2();
  const storage = new Uint8Array(1030);
  const view = storage.subarray(3, 1027);
  view.set(bytes.subarray(512));
  view.set(bytes.subarray(0, 512), 512);

  expect(validateUf2(view, manifestFor(view), profile)).toMatchObject({
    ok: true,
    blockCount: 2,
    minAddress: 0x10000000,
    maxAddressExclusive: 0x10000200,
  });
});

test('accepts a payload ending exactly at the exclusive flash limit', () => {
  const bytes = twoBlockUf2();
  new DataView(bytes.buffer).setUint32(512 + 12, 0x101fff00, true);

  expect(validateUf2(bytes, manifestFor(bytes), profile)).toMatchObject({
    ok: true,
    maxAddressExclusive: 0x10200000,
  });
});

test.each([
  ['first magic', 0, 0, 'magic'],
  ['second magic', 4, 0, 'magic'],
  ['final magic', 508, 0, 'magic'],
  ['a 477-byte payload', 16, 477, 'payload'],
  ['an empty payload', 16, 0, 'payload'],
  ['a missing family flag', 8, 0, 'family'],
  ['a wrong block family', 28, 0xe48bff56, 'family'],
  ['a non-main-flash block', 8, 0x00002001, 'non-main-flash'],
  ['a file-container block', 8, 0x00003000, 'non-main-flash'],
  ['a target below XIP flash', 12, 0x0fffffff, 'address'],
  ['a payload ending above XIP flash', 12, 0x101fffff, 'address'],
  ['an overflowing payload end', 12, 0xffffff80, 'address'],
  ['a duplicate block number', 20, 0, 'block-number'],
  ['a block number outside the complete set', 20, 2, 'block-number'],
  ['an inconsistent declared block count', 24, 1, 'block-count'],
])('rejects %s in the second block even when the file hash matches', (_name, offset, value, code) => {
  const bytes = twoBlockUf2();
  new DataView(bytes.buffer).setUint32(512 + offset, value, true);

  expect(validateUf2(bytes, manifestFor(bytes), profile)).toMatchObject({ ok: false, code });
});

test.each([
  ['MD5 checksum', 0x00006000],
  ['extension tags', 0x0000a000],
])('rejects a full-payload %s block even when the file hash matches', (_name, flags) => {
  const bytes = twoBlockUf2();
  const view = new DataView(bytes.buffer);
  view.setUint32(512 + 8, flags, true);
  view.setUint32(512 + 16, 476, true);

  expect(validateUf2(bytes, manifestFor(bytes), profile)).toMatchObject({ ok: false, code: 'unsupported-flags' });
});

test('rejects a truncated UF2 whose length is not a multiple of 512', () => {
  const bytes = twoBlockUf2().subarray(0, 1023);
  expect(validateUf2(bytes, manifestFor(bytes), profile)).toMatchObject({ ok: false, code: 'file-length' });
});

test('rejects an empty UF2', () => {
  const bytes = new Uint8Array();
  expect(validateUf2(bytes, manifestFor(bytes), profile)).toMatchObject({ ok: false, code: 'file-length' });
});

test('rejects a missing block even when all remaining blocks agree on the declared count', () => {
  const bytes = twoBlockUf2().subarray(0, 512);
  expect(validateUf2(bytes, manifestFor(bytes), profile)).toMatchObject({ ok: false, code: 'block-count' });
});

test.each([
  ['a wrong byte length', { byteLength: 512 }, 'manifest-length'],
  ['a wrong SHA-256', { sha256: '0'.repeat(64) }, 'hash'],
  ['the other board profile ID', { boardId: 'waveshare.rp2350-usb-a' }, 'profile'],
  ['a wrong manifest family', { uf2FamilyId: 0xe48bff56 }, 'family'],
  ['an empty version', { version: '' }, 'manifest-version'],
  ['an address range outside profile flash', { maxAddressExclusive: 0x10200001 }, 'manifest-range'],
  ['a fractional address bound', { maxAddressExclusive: 0x10000200 + 0.5 }, 'manifest-range'],
  ['an empty address range', { maxAddressExclusive: 0x10000000 }, 'manifest-range'],
  ['an address range excluding part of the file', { maxAddressExclusive: 0x100001ff }, 'address'],
])('rejects a manifest with %s', (_name, overrides, code) => {
  const bytes = twoBlockUf2();
  expect(validateUf2(bytes, manifestFor(bytes, overrides), profile)).toMatchObject({ ok: false, code });
});

test('rejects a profile with a widened flash window', () => {
  const bytes = twoBlockUf2();
  const widerProfile = { ...profile, flashBytes: 0x400000 };
  expect(validateUf2(bytes, manifestFor(bytes), widerProfile)).toMatchObject({ ok: false, code: 'profile' });
});

test('rejects payload corruption when the original manifest is supplied', () => {
  const bytes = twoBlockUf2();
  const manifest = manifestFor(bytes);
  bytes[512 + 32] ^= 0xff;

  expect(validateUf2(bytes, manifest, profile)).toMatchObject({ ok: false, code: 'hash' });
});

test('hashes the empty message to the known SHA-256 digest', () => {
  expect(sha256Hex(new Uint8Array())).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('hashes a nonzero-offset subarray to the known SHA-256 digest for abc', () => {
  const bytes = new Uint8Array([0xff, 0x61, 0x62, 0x63, 0xff]);
  expect(sha256Hex(bytes.subarray(1, 4))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test.each([[55], [56], [63], [64], [65]])('matches an independent SHA-256 implementation for %i bytes', (length) => {
  const bytes = Uint8Array.from({ length }, (_, index) => index);
  expect(sha256Hex(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
});
