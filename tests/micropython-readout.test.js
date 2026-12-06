import { expect, test } from 'bun:test';
import { BoardSessionController } from '../src/features/session/session-controller';

function fixture(replyToCommand) {
  const writes = [];
  const emitBytes = (text) => listener({ type: 'data', bytes: new TextEncoder().encode(text) });
  let listener;
  const controller = new BoardSessionController({
    subscribe(callback) { listener = callback; return () => {}; },
    async requestPermission(deviceId) {
      return { status: 'granted', deviceId, device: { manufacturerName: 'MicroPython', productName: 'Board in FS mode' } };
    },
    async connect(deviceId) { return { deviceId, sessionId: 'test-cdc' }; },
    async disconnect() {},
    async write(_session, bytes) {
      const command = new TextDecoder().decode(bytes);
      writes.push(command);
      const tag = command.match(/BPINFO[0-9]+:/)?.[0];
      if (tag) emitBytes(`\r\n${tag}["micropython",[1,26,1,"preview"],"Raspberry Pi Pico 2 with RP2350"]\r\n>>> `);
      replyToCommand?.(command, emitBytes);
      return bytes.length;
    },
  });
  return { controller, emitBytes, writes };
}

const banner = 'MicroPython v1.29.0 on 2026-08-24; Raspberry Pi Pico2 with RP2350\r\n';

function waitForScript(controller, phase) {
  const reached = () => controller.getState().script?.phase === phase;
  if (reached()) return Promise.resolve();
  return new Promise((resolve) => {
    const off = controller.subscribe(() => {
      if (!reached()) return;
      off();
      resolve();
    });
  });
}

test('the terminal only sends a single REPL line when the MicroPython prompt is idle', async () => {
  const { controller, emitBytes, writes } = fixture();
  await controller.connect(5);
  emitBytes(banner + '>>');
  expect(await controller.sendMicroPythonLine('help()')).toBe(false);
  emitBytes('> ');
  expect(controller.getState().replReady).toBe(true);
  expect(await controller.sendMicroPythonLine('print(1)\nprint(2)')).toBe(false);
  expect(await controller.sendMicroPythonLine('help()')).toBe(true);
  expect(await controller.sendMicroPythonLine('help()')).toBe(false);
  expect(writes).toEqual(['help()\r']);
  emitBytes('help()\r\nMicroPython help\r\n>>> ');
  expect(controller.getState().replReady).toBe(true);
  expect(controller.trace.getSnapshot().serialText).toContainEqual(expect.objectContaining({ direction: 'TX', text: 'help()' }));
  await controller.disconnect();
  expect(await controller.sendMicroPythonLine('help()')).toBe(false);
});

test('MicroPython USB identification lets the user recover a prompt missed before connecting', async () => {
  const { controller, emitBytes, writes } = fixture();
  await controller.connect(5);
  expect(await controller.sendMicroPythonLine('help()')).toBe(false);
  expect(await controller.interruptMicroPython('a different port')).toBe(false);
  expect(writes).toEqual([]);
  expect(await controller.interruptMicroPython('test-cdc')).toBe(true);
  emitBytes('\r\nKeyboardInterrupt\r\n>>> ');
  expect(await controller.sendMicroPythonLine('help()')).toBe(true);
  expect(writes).toEqual(['\x03', 'help()\r']);
  await controller.disconnect();
  expect(await controller.interruptMicroPython('test-cdc')).toBe(false);
});

test('a Studio script uses flow-controlled USB upload and returns to the interactive prompt', async () => {
  let uploaded = '';
  let sending = false;
  const { controller, emitBytes, writes } = fixture((command, emit) => {
    switch (command) {
      case '\x01': emit('\r\nraw REPL; CTRL-B to exit\r\n>'); break;
      case '\x05A\x01': sending = true; emit('R\x01\x20\x00'); break;
      case '\x04':
        sending = false;
        emit('\x04hello from the board\x04');
        emit('\x04>');
        break;
      case '\x02': emit('\r\n>>> '); break;
      default:
        if (sending) {
          expect(command.length).toBeLessThanOrEqual(32);
          uploaded += command;
          emit('\x01');
        }
    }
  });
  const source = 'def main():\n    print("hello from the board")\nmain()\n';
  await controller.connect(5);
  expect(controller.runMicroPythonScript('main.py', source)).toMatch(/prompt/i);
  emitBytes(banner + '>>> ');
  expect(controller.runMicroPythonScript('main.py', source)).toBeUndefined();
  expect(await controller.sendMicroPythonLine('help()')).toBe(false);
  await waitForScript(controller, 'finished');
  expect(uploaded).toBe(source);
  expect(writes).not.toContain('\x03');
  expect(writes.at(-1)).toBe('\x02');
  expect(controller.getState()).toMatchObject({ status: 'monitoring', replReady: true });
  expect(controller.trace.getSnapshot().serialText).toContainEqual(expect.objectContaining({
    direction: 'RX', text: 'hello from the board',
  }));
});

test('a running script can be stopped and its exception reaches Console', async () => {
  const { controller, emitBytes, writes } = fixture((command, emit) => {
    if (command === '\x01') emit('\r\nraw REPL; CTRL-B to exit\r\n>');
    if (command === '\x05A\x01') emit('R\x01\x40\x00');
    if (command === '\x04') emit('\x04');
    if (command === '\x03') emit('\x04KeyboardInterrupt\r\n\x04>');
    if (command === '\x02') emit('\r\n>>> ');
  });
  await controller.connect(5);
  emitBytes(banner + '>>> ');
  expect(controller.runMicroPythonScript('loop.py', 'while True:\n    pass\n', 'test-cdc')).toBeUndefined();
  await waitForScript(controller, 'running');
  expect(await controller.interruptMicroPython('test-cdc')).toBe(true);
  await waitForScript(controller, 'failed');
  expect(writes.slice(-2)).toEqual(['\x03', '\x02']);
  expect(controller.getState().replReady).toBe(true);
  expect(controller.trace.getSnapshot().serialText.at(-1)).toMatchObject({ text: 'KeyboardInterrupt' });
});

test('system readings are requested on demand for RP2350 and parsed from its own reply', async () => {
  const { controller, emitBytes, writes } = fixture((command, emit) => {
    const tag = command.match(/BPSTAT[0-9]+:/)?.[0];
    if (tag) emit('\r\n' + tag + '[150000000,230400,14020]\r\n>>> ');
  });
  await controller.connect(5);
  emitBytes(banner);
  expect(await controller.readRp2350System()).toBeUndefined();
  expect(writes).toEqual([]);
  emitBytes('>>> ');
  expect(await controller.readRp2350System()).toMatchObject({
    cpuHz: 150000000, freeHeapBytes: 230400, temperatureC: expect.any(Number),
  });
  expect(writes[0]).toEndWith('\r');
  expect(writes[0]).not.toMatch(/[\x03\x04]/);
  expect(controller.getState().replReady).toBe(true);
});

test('a Waveshare pin read samples an existing input and uses no pin configuration arguments', async () => {
  const { controller, emitBytes, writes } = fixture((command, emit) => {
    const tag = command.match(/BPPIN[0-9]+:/)?.[0];
    if (tag) emit('\r\n' + tag + '["Pin(GPIO2, mode=IN, pull=PULL_UP)",1]\r\n>>> ');
  });
  await controller.connect(5);
  emitBytes(banner + '>>> ');
  expect(await controller.readRp2350Pin(16)).toBeUndefined();
  expect(writes).toEqual([]);
  expect(await controller.readRp2350Pin(2)).toEqual({ mode: 'input', level: 1 });
  expect(writes[0]).toContain('.Pin(2)');
  expect(writes[0]).not.toContain('.Pin(2,');
});

test('MicroPython opens passively and a split banner identifies only the reported runtime and machine', async () => {
  const { controller, emitBytes, writes } = fixture();
  await controller.connect(5);
  emitBytes('MicroPython v1.25.');
  emitBytes('0 on 2025-04-15; Raspberry Pi Pico 2 with RP2350\r\n>>> ');
  expect(writes).toEqual([]);
  expect(controller.getState()).toMatchObject({
    status: 'monitoring', microPython: { version: '1.25.0', machine: 'Raspberry Pi Pico 2 with RP2350', source: 'banner' },
  });
  await controller.disconnect();
  expect(controller.getState().microPython).toBeUndefined();
});

test('the optional version read sends nothing to a busy REPL and uses the same session at an idle prompt', async () => {
  const { controller, emitBytes, writes } = fixture();
  await controller.monitorSerial(5);
  emitBytes('script says >>> ');
  expect(await controller.readMicroPythonDetails()).toBe(false);
  expect(writes).toEqual([]);
  emitBytes('\r\n>>');
  emitBytes('> ');
  expect(await controller.readMicroPythonDetails()).toBe(true);
  expect(writes).toHaveLength(1);
  expect(writes[0]).not.toContain('\x03');
  expect(writes[0]).not.toContain('\x04');
  expect(controller.getState()).toMatchObject({
    status: 'monitoring', connection: { sessionId: 'test-cdc' },
    microPython: { version: '1.26.1-preview', source: 'repl' },
  });
});
