export type Rp2350SystemReadings = {
  cpuHz?: number;
  freeHeapBytes?: number;
  temperatureC?: number;
};

export type Rp2350PinReading =
  | { mode: 'input'; level: 0 | 1 }
  | { mode: 'output' | 'open drain' | 'alternate function' };

// Exposed GPIOs on both Waveshare USB-A and USB-C carriers.
export function isWaveshareGpio(gpio: number) {
  return Number.isInteger(gpio) && ((gpio >= 0 && gpio <= 10) || (gpio >= 26 && gpio <= 29));
}

export function reportsRp2350(machine: string | undefined) {
  return /\bRP2350A?\b/i.test(machine ?? '');
}

const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export function parseRp2350System(value: unknown): Rp2350SystemReadings | undefined {
  if (!Array.isArray(value) || value.length !== 3) return;
  const [cpu, heap, adc]: unknown[] = value;
  const cpuHz = positiveInteger(cpu) ? cpu : undefined;
  const freeHeapBytes = heap === 0 || positiveInteger(heap) ? heap : undefined;
  // RP2350's nominal sensor transfer function, using the carrier's 3.3 V ADC reference.
  const degrees = positiveInteger(adc) && adc <= 65535 ? 27 - (adc * 3.3 / 65535 - 0.706) / 0.001721 : NaN;
  const temperatureC = degrees >= -50 && degrees <= 150 ? degrees : undefined;
  if (cpuHz !== undefined || freeHeapBytes !== undefined || temperatureC !== undefined) {
    return { cpuHz, freeHeapBytes, temperatureC };
  }
}

export function parseRp2350Pin(value: unknown, gpio: number): Rp2350PinReading | undefined {
  if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string') return;
  const match = /^Pin\((?:GPIO|GP)?(\d+), mode=(IN|OUT|OPEN_DRAIN|ALT)(?:, [^)]*)?\)$/.exec(value[0]);
  if (!match || Number(match[1]) !== gpio) return;
  switch (match[2]) {
    case 'IN': return value[1] === 0 || value[1] === 1 ? { mode: 'input', level: value[1] } : undefined;
    case 'OUT': return { mode: 'output' };
    case 'OPEN_DRAIN': return { mode: 'open drain' };
    case 'ALT': return { mode: 'alternate function' };
  }
}
