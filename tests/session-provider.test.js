import { expect, test } from 'bun:test';

import { BoardSessionController } from '../src/features/session/session-controller';

const profile = 'waveshare.rp2350-usb-c';
const caps = {
  capabilities: { 'led.rgb': false, 'usb.pio': false, 'firmware.uf2': true },
  resources: { nativeUsbRole: 'device', pioUsbRole: 'inactive' }, maxFrameBytes: 4096,
};
const peer = { ...caps, boardId: profile, chip: 'RP2350A', boardRevision: null,
  firmware: '0.1.0', flashBytes: 2097152, transports: ['usb'] };

function fake({ permission = 'granted', identity = peer, firstTimeout = false, flash = false, terminal = false, firmwareStatus } = {}) {
  const operations = [];
  const unsubscribers = new Set();
  let session = 0;
  const emit = (event) => unsubscribers.forEach((subscriber) => subscriber(event));
  const controller = new BoardSessionController({
    async requestPermission(deviceId) {
      operations.push(['permission', deviceId]);
      return { status: permission, deviceId, device: null };
    },
    async connect(deviceId) {
      const sessionId = 'usb-' + ++session;
      operations.push(['connect', sessionId, deviceId]);
      return { sessionId, deviceId };
    },
    async disconnect() { operations.push(['disconnect']); },
    subscribe(subscriber) {
      unsubscribers.add(subscriber);
      return () => unsubscribers.delete(subscriber);
    },
    async write(sessionId, data) {
      const request = JSON.parse(new TextDecoder().decode(data));
      operations.push([request.method, sessionId]);
      if (terminal) {
        emit({ type: 'data', bytes: new TextEncoder().encode('opened EP0') });
        emit({ type: 'data', bytes: Uint8Array.of(13, 10) });
        return data.length;
      }
      const result = request.method === 'hello' ? identity
        : request.method === 'firmware.status' ? (firmwareStatus ?? {
          boardId: identity.boardId, firmware: identity.firmware, flashBytes: identity.flashBytes,
        }) : caps;
      const response = firstTimeout && session === 1
        ? { ok: false, error: { code: 'timeout', message: 'Timed out' } }
        : { ok: true, result };
      emit({ type: 'data', bytes: new TextEncoder().encode(JSON.stringify({ v: 1, id: request.id, ...response }) + '\n') });
      return data.length;
    },
  }, flash ? {
    async scan() {
      const newDevice = operations.some(([method]) => method === 'flash');
      return { supported: true, devices: newDevice
        ? [{ vendorId: 0x2e8a, productId: 0x0009, deviceId: 8, interfaces: [{ interfaceClass: 2, interfaceSubclass: 2 }] }]
        : [] };
    },
    async copy(id, uri) { operations.push(['flash', id, uri]); return { status: 'indeterminate' }; },
    cancel() {},
  } : undefined);
  return { controller, operations, emit };
}

test('the board reports its installed firmware before the session becomes ready', async () => {
  const { controller, operations } = fake();
  const seen = [];
  controller.subscribe(() => seen.push(controller.getState().status));
  await controller.connect(7, profile);
  expect(controller.getState()).toMatchObject({ status: 'ready', identity: { boardId: profile } });
  expect(seen).toEqual(['permission', 'connecting', 'identifying', 'ready']);
  expect(operations).toEqual([
    ['permission', 7], ['connect', 'usb-1', 7], ['hello', 'usb-1'], ['capabilities.get', 'usb-1'], ['firmware.status', 'usb-1'],
  ]);
  await controller.disconnect();
  expect(controller.getState().status).toBe('disconnected');
});

test('denial and mismatched identity never show ready', async () => {
  const denied = fake({ permission: 'denied' });
  await denied.controller.connect(7, profile);
  expect(denied.controller.getState()).toMatchObject({ status: 'error', reason: 'permission-denied' });
  expect(denied.operations).toEqual([['permission', 7]]);
  const wrong = fake({ identity: { ...peer, boardId: 'waveshare.rp2350-usb-a' } });
  await wrong.controller.connect(7, profile);
  expect(wrong.controller.getState()).toMatchObject({ status: 'monitoring', verificationFailure: 'identity' });
  expect(wrong.operations).not.toContainEqual(['disconnect']);
});

test('handshake timeout keeps the original port open until the user disconnects', async () => {
  const { controller, operations } = fake({ firstTimeout: true });
  await controller.connect(7, profile);
  expect(controller.getState()).toMatchObject({
    status: 'monitoring', verificationFailure: 'timeout', connection: { sessionId: 'usb-1' },
  });
  await controller.connect(7, profile);
  expect(operations).toEqual([
    ['permission', 7], ['connect', 'usb-1', 7], ['hello', 'usb-1'],
  ]);
  await controller.disconnect();
  expect(operations.at(-1)).toEqual(['disconnect']);
  expect(controller.getState().status).toBe('disconnected');
});

test('plain-text RX explains a failed hello and can be read through a passive serial session', async () => {
  const { controller, operations, emit } = fake({ terminal: true });
  await controller.connect(7);
  expect(controller.getState()).toMatchObject({ status: 'monitoring', verificationFailure: 'serial-only-firmware' });
  expect(controller.trace.getSnapshot().serialText[0].text).toBe('opened EP0');
  expect(controller.trace.getSnapshot().debug).toEqual(expect.arrayContaining([
    expect.objectContaining({ stage: 'permission' }),
    expect.objectContaining({ stage: 'firmware', level: 'warn', text: expect.stringContaining('hello') }),
    expect.objectContaining({ stage: 'firmware', level: 'error', code: 'serial-only-firmware' }),
  ]));

  expect(controller.getState()).toMatchObject({ status: 'monitoring', deviceId: 7 });
  expect(controller.getState()).not.toHaveProperty('identity');
  emit({ type: 'data', bytes: new TextEncoder().encode('still streaming\n') });
  expect(controller.trace.getSnapshot().serialText.at(-1).text).toBe('still streaming');
  expect(operations.filter(([method]) => method === 'hello')).toHaveLength(1);
  emit({ type: 'state', state: { state: 'disconnected', reason: 'device-detached', sessionId: 'usb-1', deviceId: 7 } });
  expect(controller.getState().status).toBe('disconnected');
});

test('explicit serial monitoring opens the port and sends no commands', async () => {
  const { controller, operations } = fake();
  await controller.monitorSerial(7);
  expect(controller.getState()).toMatchObject({ status: 'monitoring' });
  expect(operations).toEqual([['permission', 7], ['connect', 'usb-1', 7]]);
});

test('a conflicting firmware.status reply leaves the installed version unverified', async () => {
  const { controller } = fake({ firmwareStatus: { boardId: profile, firmware: '4.2.0', flashBytes: 2097152 } });
  await controller.connect(7);
  expect(controller.getState()).toMatchObject({ status: 'monitoring', verificationFailure: 'firmware-status' });
  expect(controller.getState()).not.toHaveProperty('identity');
  expect(controller.trace.getSnapshot().debug.at(-1)).toMatchObject({
    stage: 'usb', text: expect.stringContaining('stays open'),
  });
});

test('detach clears the verified session and a re-enumerated device must verify again', async () => {
  const { controller, emit } = fake();
  await controller.connect(7);
  const detached = (sessionId, deviceId) => emit({ type: 'state', state: {
    state: 'disconnected', reason: 'device-detached', sessionId, deviceId,
  } });
  detached('stale', 7);
  expect(controller.getState().status).toBe('ready');
  detached('usb-1', 7);
  expect(controller.getState().status).toBe('disconnected');
  await controller.connect(8);
  detached('usb-1', 7);
  expect(controller.getState()).toMatchObject({ status: 'ready', deviceId: 8 });
});

test('an indeterminate write can succeed only after the new device reports the selected profile and release', async () => {
  const good = fake({ flash: true });
  await good.controller.installFirmware(profile, 'content://selected');
  expect(good.controller.getState()).toMatchObject({ status: 'ready', deviceId: 8, verifiedInstall: true });
  expect(good.operations).toContainEqual(['connect', 'usb-1', 8]);
  const old = fake({ flash: true, identity: { ...peer, firmware: '0.0.9' } });
  await old.controller.installFirmware(profile, 'content://selected');
  expect(old.controller.getState()).toMatchObject({ status: 'monitoring', verifyingUpdate: true, verificationFailure: 'firmware-version' });
  const wrong = fake({ flash: true, identity: { ...peer, boardId: 'waveshare.rp2350-usb-a' } });
  await wrong.controller.installFirmware(profile, 'content://selected');
  expect(wrong.controller.getState()).toMatchObject({ status: 'monitoring', verifyingUpdate: true, verificationFailure: 'identity' });
  const denied = fake({ flash: true, permission: 'denied' });
  await denied.controller.installFirmware(profile, 'content://selected');
  expect(denied.controller.getState()).toMatchObject({ status: 'recovery', reason: 'permission-denied' });
});
