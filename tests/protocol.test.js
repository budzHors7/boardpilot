import { expect, test } from 'bun:test';

import { createLineDecoder } from '../src/features/protocol/line-decoder';
import { ProtocolClient, handshake, parseIdentity, parseResponse } from '../src/features/protocol/frames';

const bytes = (value) => new TextEncoder().encode(value);
const profile = 'waveshare.rp2350-usb-c';
const capabilities = {
  capabilities: { 'led.rgb': false, 'usb.pio': false, 'firmware.uf2': true },
  resources: { nativeUsbRole: 'device', pioUsbRole: 'inactive' },
  maxFrameBytes: 4096,
};
const identity = {
  chip: 'RP2350A', boardId: profile, boardRevision: null, firmware: '0.1.0',
  flashBytes: 2097152, transports: ['usb'], ...capabilities,
};

test('assembles split UTF-8, multiple JSON lines and overflow recovery', () => {
  const decoder = createLineDecoder();
  const push = (chunk) => {
    const lines = [];
    decoder.push(chunk, (line) => lines.push(line));
    return lines;
  };
  const input = bytes('{"x":"Ω"}\n{}\r\n');
  expect(push(input.subarray(0, 7))).toEqual([]);
  expect(push(input.subarray(7))).toEqual(['{"x":"Ω"}', '{}']);
  expect(push(bytes('x'.repeat(4095) + '\n'))[0]).toHaveLength(4095);
  expect(push(bytes('x'.repeat(4096)))).toEqual([]);
  expect(push(bytes('ignored\n{}\n'))).toEqual(['{}']);
  expect(push(Uint8Array.of(0xc0, 0xaf, 10, 123, 125, 10))).toEqual(['{}']);
  push(bytes('partial'));
  decoder.reset();
  expect(push(bytes('{}\n'))).toEqual(['{}']);
});

test('checks the protocol version, envelopes and identity fields', () => {
  expect(parseResponse({ v: 1, id: '1', ok: true, result: {}, later: true })).toMatchObject({ id: '1', ok: true });
  expect(parseResponse({ v: 1, id: '1', ok: false, error: { code: 'unsupported', message: 'Unknown' } })).toMatchObject({ ok: false });
  expect(parseResponse({ v: 2, id: '1', ok: true, result: {} })).toBeNull();
  expect(parseResponse({ v: 1, id: '1', ok: true, result: [] })).toBeNull();
  expect(parseResponse({ v: 1, id: '1', ok: 'true', result: {} })).toBeNull();
  expect(parseIdentity({ ...identity, later: true }, profile)).toEqual(identity);
  expect(parseIdentity({ ...identity, boardRevision: 42 }, profile)).toBeNull();
  expect(parseIdentity({ ...identity, maxFrameBytes: 4097 }, profile)).toBeNull();
  expect(parseIdentity(identity, 'waveshare.rp2350-usb-a')).toBeNull();
});

test('correlates replies and ignores unknown and duplicate IDs', async () => {
  const sent = [];
  const client = new ProtocolClient(async (data) => { sent.push(JSON.parse(new TextDecoder().decode(data))); });
  const hello = client.request('hello');
  const state = client.request('state.get');
  expect(sent.map(({ method, params }) => [method, params])).toEqual([['hello', {}], ['state.get', {}]]);
  const reply = (id, result) => bytes(JSON.stringify({ v: 1, id, ok: true, result }) + '\n');
  client.receive(reply('unknown', {}));
  client.receive(reply(sent[1].id, { status: 'ready' }));
  client.receive(reply(sent[1].id, { status: 'duplicate' }));
  client.receive(reply(sent[0].id, identity));
  expect(await state).toEqual({ status: 'ready' });
  expect(await hello).toEqual(identity);
});

test('handles device errors, timeouts and disconnect cancellation', async () => {
  let id;
  const client = new ProtocolClient(async (data) => { id = JSON.parse(new TextDecoder().decode(data)).id; });
  const first = client.request('hello');
  client.receive(bytes(JSON.stringify({ v: 1, id, ok: false, error: { code: 'unsupported', message: 'unknown' } }) + '\n'));
  await expect(first).rejects.toMatchObject({ code: 'unsupported' });
  await expect(client.request('hello', {}, 2)).rejects.toMatchObject({ code: 'timeout' });
  const last = client.request('hello');
  client.close();
  await expect(last).rejects.toMatchObject({ code: 'disconnected' });
});

test('reads hello and capabilities before producing verified identity', async () => {
  const methods = [];
  const peer = { request: async (method) => {
    methods.push(method);
    return method === 'hello' ? identity : capabilities;
  }};
  expect(await handshake(peer, profile)).toEqual(identity);
  expect(methods).toEqual(['hello', 'capabilities.get']);
  await expect(handshake(peer, 'waveshare.rp2350-usb-a')).rejects.toMatchObject({ code: 'identity' });
  await expect(handshake({ request: async () => ({ ...identity, maxFrameBytes: 1024 }) }, profile))
    .rejects.toMatchObject({ code: 'identity' });
});
