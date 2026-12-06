import { expect, test } from 'bun:test';

import { SerialTrace } from '../src/features/session/serial-trace';

const encode = (line) => new TextEncoder().encode(line);

test('keeps separate receive and transmit streams and reassembles split frames', () => {
  const trace = new SerialTrace();
  trace.push('RX', encode('{"v":1,'));
  trace.push('TX', encode('{"v":1,"id":"2"}\n'));
  trace.push('RX', encode('"id":"1"}\n'));
  trace.push('RX', encode('not a protocol frame\n'));
  expect(trace.getSnapshot().protocol.map(({ direction, text }) => [direction, text])).toEqual([
    ['TX', '{"v":1,"id":"2"}'], ['RX', '{"v":1,"id":"1"}'],
  ]);
  expect(trace.getSnapshot().raw).toHaveLength(4);
  expect(trace.getSnapshot().raw[0].text).toStartWith('7B 22 76');
});

test('keeps bounded previews, clears subscribers and drops partial frames between sessions', () => {
  const trace = new SerialTrace();
  let updates = 0;
  const off = trace.subscribe(() => { updates += 1; });
  trace.push('RX', encode('{"v":1,"id":"old"'));
  trace.resetFrames();
  trace.push('RX', encode('}\n'));
  expect(trace.getSnapshot().protocol).toHaveLength(0);
  for (let i = 0; i < 40; i++) trace.push('RX', encode('x'.repeat(512)));
  expect(trace.getSnapshot().raw).toHaveLength(32);
  expect(trace.getSnapshot().raw.at(-1)).toMatchObject({ byteLength: 512 });
  expect(trace.getSnapshot().raw.at(-1).text.length).toBeLessThan(512);
  off();
  trace.clear();
  expect(updates).toBe(42);
  expect(trace.getSnapshot().raw).toHaveLength(0);
});
