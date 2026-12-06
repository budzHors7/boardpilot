import type { Rp2350SystemReadings } from './rp2350-diagnostics';

export const SYSTEM_REFRESH_MS = 3000;

export type SystemSample = {
  at: number;
  readings: Rp2350SystemReadings;
};

export const systemMetrics = [
  { value: 'cpuHz', label: 'CPU', unit: 'MHz', divisor: 1000000, margin: 1 },
  { value: 'freeHeapBytes', label: 'Free heap', unit: 'KiB', divisor: 1024, margin: 1 },
  { value: 'temperatureC', label: 'Temperature', unit: '°C', divisor: 1, margin: 0.5 },
] as const;

type SystemMetric = (typeof systemMetrics)[number];

export function recordSystemSample(samples: readonly SystemSample[], readings: Rp2350SystemReadings, at: number) {
  const recent = samples.filter((sample) => at - sample.at <= 120000).slice(-29);
  return [...recent, { at, readings }];
}

export function systemTrend(samples: readonly SystemSample[], metric: SystemMetric) {
  const start = samples[0]?.at ?? 0;
  const durationMs = (samples.at(-1)?.at ?? start) - start;
  const values: { x: number; value: number; connect: boolean }[] = [];
  let previousAt: number | undefined;

  for (const { at, readings } of samples) {
    const value = readings[metric.value];
    if (value === undefined) {
      previousAt = undefined;
      continue;
    }
    values.push({
      x: durationMs > 0 ? (at - start) / durationMs : 1,
      value: value / metric.divisor,
      connect: previousAt !== undefined && at - previousAt <= SYSTEM_REFRESH_MS * 2,
    });
    previousAt = at;
  }

  if (values.length === 0) return;
  const readings = values.map(({ value }) => value);
  const low = Math.min(...readings);
  const high = Math.max(...readings);
  const margin = Math.max(metric.margin, (high - low) * 0.1);
  const min = metric.value === 'temperatureC' ? low - margin : Math.max(0, low - margin);
  const max = high + margin;
  const points = values.map(({ x, value, connect }) => ({
    x,
    y: (max - value) / (max - min),
    connect,
  }));
  return { min, max, durationMs, points };
}
