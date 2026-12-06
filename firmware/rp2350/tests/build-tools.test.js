import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'bun:test';

const repository = fileURLToPath(new URL('../../../', import.meta.url));
const firmware = 'firmware/rp2350';
const artifacts = `${firmware}/artifacts`;
const assets = 'modules/boardpilot-usb/android/src/main/assets/firmware';
const verifier = `${firmware}/tools/verify-artifacts.ts`;

function withFixture(run) {
  const build = join(repository, firmware, '.build');
  mkdirSync(build, { recursive: true });
  const root = mkdtempSync(join(build, 'publication-test-'));
  return Promise.resolve().then(() => run(root)).finally(() => rmSync(root, { recursive: true, force: true }));
}

function copyRelease(root) {
  for (const path of [artifacts, assets, `${firmware}/tools`, 'src/features/boards/board-profiles.ts',
    'src/features/firmware/firmware-catalog.ts', 'src/features/firmware/firmware-manifest.ts', 'src/features/firmware/uf2.ts']) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    cpSync(join(repository, path), join(root, path), { recursive: true });
  }
}

function runVerifier(root, ...args) {
  const command = Bun.spawnSync([process.execPath, join(root, verifier), ...args]);
  return { status: command.exitCode, message: command.stderr.toString() };
}

test('the standalone verifier restores a release interrupted between directory swaps', () => withFixture((root) => {
  copyRelease(root);
  const transaction = join(root, firmware, '.build/release-transaction');
  mkdirSync(join(transaction, 'artifacts'), { recursive: true });
  mkdirSync(join(transaction, 'assets'), { recursive: true });
  writeFileSync(join(transaction, 'prepared.json'), JSON.stringify({ artifacts: true, assets: true }));
  cpSync(join(root, assets), join(transaction, 'assets/pending'), { recursive: true });
  cpSync(join(root, artifacts), join(transaction, 'artifacts/pending'), { recursive: true });
  renameSync(join(root, artifacts), join(transaction, 'artifacts/previous'));

  const result = runVerifier(root);
  expect(result).toEqual({ status: 0, message: '' });
  expect(existsSync(join(root, artifacts))).toBe(true);
  expect(existsSync(transaction)).toBe(false);
}), 15000);

test('direct packaging and verification respect the shared publication lock', () => withFixture(async (root) => {
  copyRelease(root);
  const canonical = realpathSync(join(root, firmware));
  const name = process.platform === 'win32' ? canonical.toLowerCase() : canonical;
  const port = 16000 + createHash('sha256').update(name).digest().readUInt16BE() % 16000;
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  try {
    for (const args of [[], ['--package']]) {
      const result = runVerifier(root, ...args);
      expect(result.status).toBe(1);
      expect(result.message).toContain('Firmware publication is already running');
    }
  } finally {
    server.close();
  }
}), 15000);

test('direct packaging uses the last complete candidate pair while a new build has finished only USB-C', () => withFixture((root) => {
  copyRelease(root);
  const build = join(root, firmware, '.build');
  const name = (suffix) => `boardpilot-waveshare-rp2350-${suffix}-0.1.0.uf2`;
  const oldUsbC = readFileSync(join(root, artifacts, name('usb-c')));
  const oldUsbA = readFileSync(join(root, artifacts, name('usb-a')));
  const newUsbC = Buffer.from(oldUsbC);
  // Change a trailing flash payload byte while retaining the valid UF2 and board identity.
  newUsbC[newUsbC.length - 512 + 32 + 255] ^= 1;
  for (const [suffix, image] of [['usb-c', newUsbC], ['usb-a', oldUsbA]]) {
    mkdirSync(join(build, suffix), { recursive: true });
    writeFileSync(join(build, suffix, 'boardpilot.uf2'), image);
  }
  writeFileSync(join(build, 'release-candidates.json'), JSON.stringify({
    'usb-c': oldUsbC.toString('base64'),
    'usb-a': oldUsbA.toString('base64'),
  }));

  expect(runVerifier(root, '--package')).toEqual({ status: 0, message: '' });
  for (const directory of [artifacts, assets]) {
    const usbC = readFileSync(join(root, directory, name('usb-c')));
    const usbA = readFileSync(join(root, directory, name('usb-a')));
    expect(createHash('sha256').update(usbA).digest('hex')).toBe(createHash('sha256').update(oldUsbA).digest('hex'));
    expect(createHash('sha256').update(usbC).digest('hex')).toBe(createHash('sha256').update(oldUsbC).digest('hex'));
  }
}), 15000);

test.skipIf(process.platform !== 'win32')('build rejects a cache without the pinned Arm compiler before running CMake', () => withFixture(async (root) => {
  const tools = `${firmware}/tools`;
  mkdirSync(dirname(join(root, tools)), { recursive: true });
  cpSync(join(repository, tools), join(root, tools), { recursive: true });
  for (const path of ['cmake/cmake-3.31.9-windows-x86_64/bin/cmake.exe', 'cmake/cmake-3.31.9-windows-x86_64/bin/ctest.exe',
    'ninja/ninja.exe', 'picotool/picotool/picotool.exe', 'pico-sdk-tools/pioasm/pioasm.exe']) {
    const tool = join(root, firmware, '.tools', path);
    mkdirSync(dirname(tool), { recursive: true });
    writeFileSync(tool, 'stand-in for an installed executable');
  }
  const result = Bun.spawn(['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    join(root, firmware, 'tools/build.ps1')], { stdout: 'ignore', stderr: 'pipe' });
  const [status, message] = await Promise.all([result.exited, new Response(result.stderr).text()]);
  expect(status).toBe(1);
  expect(message).toContain('arm-none-eabi-gcc.exe');
}), 45000);
