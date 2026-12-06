import { expect, test } from 'bun:test';
import { describeProbe } from '../src/features/usb/bootsel-probe';

test('shows the file round-trip outcome and leaves the carrier choice with the user', () => {
  expect(describeProbe({ status: 'passed', info: 'Board-ID: RP2350' })).toMatch(/created, read back, and deleted/i);
  expect(describeProbe({ status: 'passed', info: 'Board-ID: RP2350' })).not.toContain('Waveshare');
});

test('reports the Android failure reason and distinguishes picker cancellation', () => {
  expect(describeProbe({ status: 'rejected', reason: 'Drive disconnected' })).toContain('Drive disconnected');
  expect(describeProbe({ status: 'canceled' })).toMatch(/canceled/i);
});
