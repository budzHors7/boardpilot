import { expect, test } from 'bun:test';
import { recordSystemSample, systemMetrics, systemTrend } from '../src/features/session/rp2350-history';

test('the graph retains at most 30 recent readings and drops an expired history', () => {
  let samples = [];
  for (let i = 0; i < 35; i++) {
    samples = recordSystemSample(samples, { cpuHz: 150000000 }, i * 3000);
  }
  expect(samples).toHaveLength(30);
  expect(samples[0].at).toBe(15000);
  expect(recordSystemSample(samples, { cpuHz: 150000000 }, 300000)).toHaveLength(1);
});

test('the graph uses elapsed time and breaks the line for missing readings or a pause', () => {
  const samples = [
    { at: 0, readings: { cpuHz: 150000000 } },
    { at: 3000, readings: { temperatureC: 24 } },
    { at: 6000, readings: { cpuHz: 125000000 } },
    { at: 15000, readings: { cpuHz: 150000000 } },
    { at: 18000, readings: { cpuHz: 150000000 } },
  ];
  const trend = systemTrend(samples, systemMetrics[0]);
  expect(trend.durationMs).toBe(18000);
  expect(trend.points.map(({ x, connect }) => [x, connect])).toEqual([
    [0, false], [1 / 3, false], [5 / 6, false], [1, true],
  ]);
});

test('a flat zero heap reading stays visible and unsupported metrics are empty', () => {
  const samples = [{ at: 0, readings: { freeHeapBytes: 0 } }];
  const heap = systemTrend(samples, systemMetrics[1]);
  expect(heap.points).toEqual([{ x: 1, y: 1, connect: false }]);
  expect(heap.max).toBeGreaterThan(heap.min);
  expect(systemTrend(samples, systemMetrics[2])).toBeUndefined();
});
