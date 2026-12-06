import { expect, test } from 'bun:test';
import { bindSerialSession, createSerialDeliveryGate } from '../modules/boardpilot-usb/src/serial-delivery';

const packet = (sessionId, sequence = 1) => ({ sessionId, sequence, ackToken: `opaque-${sessionId}-${sequence}`, deviceId: 11, byteLength: 3 });

function transport(acks, pulls = []) {
  return {
    listenerCount: () => 1,
    pullSerialData(id, sequence, token, target) {
      pulls.push([id, sequence, token]);
      target.set([0, 255, 42]);
      return 3;
    },
    async acknowledgeSerialData(...args) { acks.push(args); return true; },
  };
}

test('metadata is pulled into JS memory and a throwing parser cannot acknowledge inside dispatch', async () => {
  const gate = createSerialDeliveryGate();
  await gate.activate('live', gate.begin(), async () => true);
  const calls = [];
  const native = {
    listenerCount: () => 1,
    pullSerialData(id, sequence, token, target) {
      calls.push([id, sequence, token]);
      target.set([0, 255, 42]);
      return 3;
    },
    async acknowledgeSerialData() { calls.push('ack'); return true; },
  };
  const event = { sessionId: 'live', sequence: 1, ackToken: 'key', deviceId: 11, byteLength: 3 };
  const result = gate.consumeData(event, bytes => {
    calls.push(Array.from(bytes));
    throw new Error('parser failed');
  }, native);
  calls.push('returned');
  await expect(result).rejects.toThrow('parser failed');
  expect(calls).toEqual([['live', 1, 'key'], [0, 255, 42], 'returned', 'ack']);
});

test('native activation rejects a terminal connection whose state event preceded its connect result', async () => {
  const gate = createSerialDeliveryGate();
  const attempt = gate.begin();
  gate.acceptState({ sessionId: 'closed', stateSequence: 3, state: 'disconnected' });
  const requested = [];
  expect(await gate.activate('closed', attempt, async id => { requested.push(id); return false; })).toBe(false);
  expect(requested).toEqual(['closed']);
  expect(gate.acceptState({ sessionId: 'closed', stateSequence: 4, state: 'connected' })).toBe(false);
});

test('the gate owns the first valid packet before the native activation promise returns', async () => {
  const gate = createSerialDeliveryGate();
  const consumed = [];
  const acks = [];
  const result = await gate.activate('current', gate.begin(), async id => {
    await gate.consumeData(packet(id), data => consumed.push(Array.from(data)), transport(acks));
    return true;
  });
  expect(result).toBe(true);
  expect(consumed).toEqual([[0, 255, 42]]);
  expect(acks).toEqual([['current', 1, 'opaque-current-1']]);
});

test('a terminal event during native activation wins over its in-flight success reply', async () => {
  const gate = createSerialDeliveryGate();
  expect(await gate.activate('current', gate.begin(), async id => {
    gate.acceptState({ sessionId: id, stateSequence: 3, state: 'disconnected' });
    return true;
  })).toBe(false);
});

test('a late native activation rejection cannot deactivate a newer attempt', async () => {
  const gate = createSerialDeliveryGate();
  let retire;
  const first = gate.activate('old', gate.begin(), () => new Promise(resolve => { retire = resolve; }));
  expect(await gate.activate('new', gate.begin(), async () => true)).toBe(true);
  retire(false);
  expect(await first).toBe(false);
  expect(gate.acceptState({ sessionId: 'new', stateSequence: 2, state: 'connected' })).toBe(true);
});

test('a removed listener and an invalidated native token cannot deliver or acknowledge', async () => {
  const gate = createSerialDeliveryGate();
  await gate.activate('live', gate.begin(), async () => true);
  const pulls = [];
  const acks = [];
  const consumed = [];
  const native = transport(acks, pulls);
  native.listenerCount = () => 0;
  await gate.consumeData(packet('live'), bytes => consumed.push(bytes), native);
  expect(pulls).toEqual([]);
  native.listenerCount = () => 1;
  native.pullSerialData = () => 0;
  await gate.consumeData(packet('live', 2), bytes => consumed.push(bytes), native);
  expect(consumed).toEqual([]);
  expect(acks).toEqual([]);
});

test('an asynchronous parser retains its credit and a duplicate cannot release it', async () => {
  const gate = createSerialDeliveryGate();
  await gate.activate('live', gate.begin(), async () => true);
  const acks = [];
  const pulls = [];
  const native = transport(acks, pulls);
  let finish;
  const pending = gate.consumeData(packet('live'), () => new Promise(resolve => { finish = resolve; }), native);
  await gate.consumeData(packet('live'), () => {}, native);
  expect(pulls).toHaveLength(1);
  expect(acks).toEqual([]);
  finish();
  await pending;
  expect(acks).toEqual([['live', 1, 'opaque-live-1']]);
});

test('delayed write and disconnect retain their original session and module across reconnect and reload', async () => {
  const sent = [];
  const calls = [];
  let owner = 'first';
  const module = name => ({
    async writeSession(id, data) {
      calls.push([name, 'write', id]);
      if (id !== owner) throw new Error('stale');
      sent.push([name, id, ...data]);
      return data.length;
    },
    async disconnectSession(id) {
      calls.push([name, 'disconnect', id]);
      if (id !== owner) throw new Error('stale');
      owner = undefined;
    },
  });
  const oldModule = module('old');
  const early = bindSerialSession(oldModule, 'first');
  await early.disconnect();
  owner = 'second';
  await expect(early.write(new Uint8Array([1]))).rejects.toThrow('stale');
  await expect(early.disconnect()).rejects.toThrow('stale');
  const second = bindSerialSession(oldModule, 'second');
  await second.disconnect();
  owner = 'third';
  const next = bindSerialSession(module('new'), 'third');
  await expect(second.write(new Uint8Array([2]))).rejects.toThrow('stale');
  await expect(second.disconnect()).rejects.toThrow('stale');
  expect(await next.write(new Uint8Array([3]))).toBe(1);
  expect(sent).toEqual([['new', 'third', 3]]);
  expect(calls).toEqual([
    ['old', 'disconnect', 'first'], ['old', 'write', 'first'], ['old', 'disconnect', 'first'],
    ['old', 'disconnect', 'second'], ['old', 'write', 'second'], ['old', 'disconnect', 'second'],
    ['new', 'write', 'third'],
  ]);
});

test('old disconnected and reordered state events cannot change the current same-device session', async () => {
  const gate = createSerialDeliveryGate();
  await gate.activate('new', gate.begin(), async () => true);
  expect(gate.acceptState({ sessionId: 'old', stateSequence: 9, state: 'disconnected', deviceId: 11 })).toBe(false);
  expect(gate.acceptState({ sessionId: 'new', stateSequence: 2, state: 'connected', deviceId: 11 })).toBe(true);
  expect(gate.acceptState({ sessionId: 'new', stateSequence: 1, state: 'connecting', deviceId: 11 })).toBe(false);
});

test('stale metadata never pulls or acknowledges a chunk', async () => {
  const gate = createSerialDeliveryGate();
  const consumed = [];
  const acks = [];
  await gate.activate('new', gate.begin(), async () => true);
  const pulls = [];
  await gate.consumeData(packet('old'), (bytes) => consumed.push(bytes), transport(acks, pulls));
  expect(pulls).toEqual([]);
  expect(consumed).toEqual([]);
  expect(acks).toEqual([]);
});

test('only increasing data sequences reach the active consumer and only consumed chunks are acknowledged', async () => {
  const gate = createSerialDeliveryGate();
  const consumed = [];
  const acks = [];
  await gate.activate('new', gate.begin(), async () => true);
  for (const sequence of [1, 1, 3, 2]) {
    await gate.consumeData(packet('new', sequence), (bytes) => consumed.push(Array.from(bytes)), transport(acks));
  }
  expect(consumed).toEqual([[0, 255, 42], [0, 255, 42]]);
  expect(acks).toHaveLength(2);
});

test('a failed consumer still acknowledges the already converted byte array', async () => {
  const gate = createSerialDeliveryGate();
  const acks = [];
  await gate.activate('new', gate.begin(), async () => true);
  await expect(gate.consumeData(packet('new'), () => { throw new Error('parser failed'); }, transport(acks))).rejects.toThrow('parser failed');
  expect(acks).toHaveLength(1);
});

test('begin deactivates the old session while a new native connect is pending', async () => {
  const gate = createSerialDeliveryGate();
  await gate.activate('old', gate.begin(), async () => true);
  gate.begin();
  expect(gate.acceptState({ sessionId: 'old', stateSequence: 2, state: 'disconnected' })).toBe(false);
});

test('a superseded connect result cannot reactivate the prior session', async () => {
  const gate = createSerialDeliveryGate();
  const older = gate.begin();
  const newer = gate.begin();
  await gate.activate('new', newer, async () => true);
  await gate.activate('old', older, async () => true);
  expect(gate.acceptState({ sessionId: 'new', stateSequence: 1, state: 'connected' })).toBe(true);
  expect(gate.acceptState({ sessionId: 'old', stateSequence: 1, state: 'connected' })).toBe(false);
});

test('terminal state stops consumption while later physical close remains observable', async () => {
  const gate = createSerialDeliveryGate();
  await gate.activate('current', gate.begin(), async () => true);
  expect(gate.acceptState({ sessionId: 'current', stateSequence: 3, state: 'error' })).toBe(true);
  let calls = 0;
  const acknowledgements = [];
  await gate.consumeData(packet('current'), () => { calls++; }, transport(acknowledgements));
  expect(calls).toBe(0);
  expect(acknowledgements).toEqual([]);
  expect(gate.acceptState({ sessionId: 'current', stateSequence: 4, state: 'disconnected' })).toBe(true);
});
