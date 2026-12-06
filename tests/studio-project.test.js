import { expect, test } from 'bun:test';

import { decodeProject, encodeProject, projectTemplate, validateFilePath } from '../src/features/studio/project';

test('MicroPython and firmware templates have real entry points and distinct frameworks', () => {
  const python = projectTemplate('Sensor', 'micropython', 'waveshare.rp2350-usb-c');
  const pico = projectTemplate('Sensor', 'firmware', 'waveshare.rp2350-usb-a');
  const esp = projectTemplate('Sensor', 'firmware', 'espressif.esp32-s3-usb-otg');
  expect([python.framework, pico.framework, esp.framework]).toEqual(['micropython', 'pico-sdk', 'esp-idf']);
  for (const project of [python, pico, esp]) {
    expect(project.files.find(({ path }) => path === project.entry)?.source.length).toBeGreaterThan(0);
    expect(decodeProject(encodeProject(project))).toEqual(project);
  }
});

test('the project archive rejects traversal, duplicate names, incompatible targets and missing entry points', () => {
  const project = projectTemplate('Sensor', 'micropython', 'waveshare.rp2350-usb-c');
  const input = (overrides) => JSON.stringify({ version: 1, ...project, ...overrides });
  for (const path of ['../evil.py', '/outside.py', 'a\\b.py', 'a//child.py', 'a/./b.py']) {
    expect(() => validateFilePath(path)).toThrow();
  }
  expect(() => decodeProject(input({ files: [...project.files, { path: 'MAIN.py', source: '' }] }))).toThrow();
  expect(() => decodeProject(input({ target: 'unknown' }))).toThrow();
  expect(() => decodeProject(input({ framework: 'pico-sdk' }))).toThrow();
  expect(() => decodeProject(input({ entry: 'missing.py' }))).toThrow();
  expect(() => decodeProject(input({ files: [{ path: 'main.py', source: 'a'.repeat(131073) }] }))).toThrow();
});
