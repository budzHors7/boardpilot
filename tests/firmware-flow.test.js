import { expect, test } from 'bun:test';

import { waitForFirmwarePort } from '../src/features/firmware/firmware-flow';

const cdc = (deviceId, vendorId = 0x2e8a) => ({
  deviceId, vendorId, productId: 0x0009, interfaces: [{ interfaceClass: 2, interfaceSubclass: 2 }],
});

test('rediscovery ignores unrelated and previously present serial devices', async () => {
  let scans = 0;
  const result = await waitForFirmwarePort(
    async () => ++scans === 1 ? [cdc(7), cdc(9, 0x1234)] : [cdc(7), cdc(8), cdc(9, 0x1234)],
    [cdc(7)], async () => {}, 2,
  );
  expect(result).toMatchObject({ deviceId: 8 });
  expect(scans).toBe(2);
});

test('never guesses between multiple freshly enumerated CDC devices', async () => {
  await expect(waitForFirmwarePort(async () => [cdc(8), cdc(9)], [], async () => {}, 2))
    .rejects.toMatchObject({ code: 'ambiguous-board' });
  await expect(waitForFirmwarePort(async () => [], [], async () => {}, 2))
    .rejects.toMatchObject({ code: 'no-board' });
});
