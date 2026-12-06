import { expect, test } from 'bun:test';

import { initialSession, reduceSession } from '../src/features/session/session-state';
import { UsbBoardTransport } from '../src/features/session/usb-transport';

const boardId = 'waveshare.rp2350-usb-c';
const other = 'waveshare.rp2350-usb-a';
const identity = {
  boardId, chip: 'RP2350A', boardRevision: null, firmware: '0.1.0',
  flashBytes: 2097152, transports: ['usb'],
  capabilities: { 'led.rgb': false, 'usb.pio': false, 'firmware.uf2': true },
  resources: { nativeUsbRole: 'device', pioUsbRole: 'inactive' }, maxFrameBytes: 4096,
};
const permission = { type: 'REQUEST_PERMISSION', attempt: 1, deviceId: 7, expectedProfile: boardId };
const granted = { type: 'PERMISSION_GRANTED', attempt: 1, deviceId: 7 };
const connection = { sessionId: 'session-1', deviceId: 7 };
const connected = { type: 'PORT_OPEN', attempt: 1, deviceId: 7, connection };
const verified = { type: 'IDENTIFIED', attempt: 1, deviceId: 7, sessionId: 'session-1', identity };
const step = (...actions) => actions.reduce(reduceSession, initialSession);

test('only the current acknowledged identity reaches ready', () => {
  expect(step(permission).status).toBe('permission');
  expect(step(permission, granted).status).toBe('connecting');
  expect(step(permission, granted, connected).status).toBe('identifying');
  expect(step(permission, granted, connected, verified)).toMatchObject({ status: 'ready', identity });
  expect(step(permission, granted, verified).status).toBe('connecting');
  expect(step(permission, granted, connected, { ...verified, attempt: 2 }).status).toBe('identifying');
  expect(step(permission, granted, connected, { ...verified, deviceId: 8 }).status).toBe('identifying');
  expect(step(permission, granted, connected, { ...verified, sessionId: 'old' }).status).toBe('identifying');
  expect(step(permission, granted, connected, { ...verified, identity: { ...identity, boardId: other } }).status).toBe('error');
});

test('handles permission denial, timeout, disconnect and discovery', () => {
  const failure = { type: 'FAILED', attempt: 1, reason: 'permission-denied' };
  expect(step(permission, failure)).toMatchObject({ status: 'error', reason: 'permission-denied' });
  expect(step(permission, granted, connected, { ...failure, reason: 'timeout' })).toMatchObject({ status: 'error', reason: 'timeout' });
  expect(step(permission, granted, connected, verified, { type: 'DISCONNECT', attempt: 1 }).status).toBe('disconnected');
  expect(step({ type: 'DISCOVER', attempt: 1, expectedProfile: boardId }).status).toBe('discovering');
});

test('retains update context through detach, indeterminate close, discovery and recovery', () => {
  const update = { type: 'UPDATE_STARTED', attempt: 3, expectedProfile: boardId };
  const detached = { type: 'DETACHED', attempt: 3 };
  expect(step(update, detached).status).toBe('updating');
  const closed = { type: 'WRITE_ENDED', attempt: 3, indeterminate: true };
  expect(step(update, detached, closed)).toMatchObject({
    status: 'discovering', expectedProfile: boardId, verifyingUpdate: true, copyOutcome: 'indeterminate',
  });
  const denied = { type: 'FAILED', attempt: 3, reason: 'timeout' };
  expect(step(update, detached, closed, denied)).toMatchObject({ status: 'recovery', reason: 'timeout' });
  expect(step(update, closed, denied, { type: 'DISCOVER', attempt: 4, expectedProfile: boardId }).status).toBe('discovering');
});

test('binds reads, writes and disconnects to the activated native session', async () => {
  const listeners = new Map();
  const calls = [];
  const native = {
    addListener(name, listener) {
      listeners.set(name, listener);
      return { remove: () => listeners.delete(name) };
    },
    listenerCount(name) { return Number(listeners.has(name)); },
    async connect(deviceId) {
      expect(listeners.has('onSerialStateChanged')).toBe(true);
      expect(listeners.has('onSerialData')).toBe(true);
      return { sessionId: 'session', deviceId };
    },
    async activateSession(sessionId) {
      listeners.get('onSerialData')({ sessionId, sequence: 1, ackToken: 'a', byteLength: 1 });
      return true;
    },
    pullSerialData(sessionId, sequence, token, target) {
      calls.push(['pull', sessionId, sequence, token]);
      target[0] = 42;
      return 1;
    },
    async acknowledgeSerialData(...args) { calls.push(['ack', ...args]); return true; },
    async writeSession(sessionId, bytes) { calls.push(['write', sessionId, ...bytes]); return bytes.length; },
    async disconnectSession(sessionId) { calls.push(['close', sessionId]); },
  };
  const transport = new UsbBoardTransport(native);
  const data = [];
  const unsubscribe = transport.subscribe((event) => { if (event.type === 'data') data.push(...event.bytes); });
  expect(await transport.connect(7)).toMatchObject({ deviceId: 7 });
  await expect(transport.write('old-session', Uint8Array.of(18))).rejects.toMatchObject({ code: 'disconnected' });
  expect(await transport.write('session', Uint8Array.of(19))).toBe(1);
  await transport.disconnect();
  unsubscribe();
  expect(data).toEqual([42]);
  expect(calls).toEqual([
    ['pull', 'session', 1, 'a'], ['ack', 'session', 1, 'a'], ['write', 'session', 19], ['close', 'session'],
  ]);
  expect(listeners.size).toBe(0);
});
