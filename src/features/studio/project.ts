import { BOARD_PROFILES } from '../boards/board-profiles';

export const studioTargets = [
  ...BOARD_PROFILES.map(({ id, displayName }) => ({ value: id, label: displayName })),
  { value: 'espressif.esp32-s3-usb-otg', label: 'Espressif ESP32-S3-USB-OTG' },
] as const;

export type ProjectTarget = (typeof studioTargets)[number]['value'];
export type ProjectKind = 'micropython' | 'firmware';
export type StudioFile = { path: string; source: string };
export type StudioProject = {
  name: string;
  kind: ProjectKind;
  target: ProjectTarget;
  framework: 'micropython' | 'pico-sdk' | 'esp-idf';
  entry: string;
  files: StudioFile[];
};

export const MAX_FILES = 64;
export const MAX_SOURCE_LENGTH = 131072;
export const MAX_PROJECT_SOURCE_LENGTH = 262144;
const MAX_ARCHIVE_JSON_LENGTH = 2 * 1024 * 1024;

export function projectName(value: string) {
  const name = value.trim();
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) {
    throw new Error('Enter a project name with 1 to 80 characters.');
  }
  return name;
}

export function validateFilePath(path: string) {
  if (!path || path.length > 160 || !path.split('/').every((part) =>
    /^[a-z0-9_][a-z0-9._ -]{0,79}$/i.test(part) && !/[. ]$/.test(part))) {
    throw new Error('Enter a relative file path, such as src/main.py.');
  }
  return path;
}

function frameworkFor(kind: ProjectKind, target: ProjectTarget): StudioProject['framework'] {
  if (kind === 'micropython') return 'micropython';
  return target === 'espressif.esp32-s3-usb-otg' ? 'esp-idf' : 'pico-sdk';
}

const picoSources: StudioFile[] = [
  { path: 'CMakeLists.txt', source: [
    'cmake_minimum_required(VERSION 3.13)',
    'set(PICO_BOARD pico2 CACHE STRING "RP2350 SDK board")',
    'include($ENV{PICO_SDK_PATH}/external/pico_sdk_import.cmake)',
    'project(boardpilot_firmware C CXX ASM)',
    'pico_sdk_init()',
    'if(NOT PICO_SDK_VERSION_STRING STREQUAL "2.3.1")',
    '  message(FATAL_ERROR "BoardPilot Studio expects Pico SDK 2.3.1")',
    'endif()',
    'add_executable(boardpilot_firmware main.c)',
    'target_link_libraries(boardpilot_firmware pico_stdlib)',
    'pico_override_flash_size(boardpilot_firmware 2097152)',
    'pico_enable_stdio_usb(boardpilot_firmware 1)',
    'pico_enable_stdio_uart(boardpilot_firmware 0)',
    'pico_add_extra_outputs(boardpilot_firmware)',
    '',
  ].join('\n') },
  { path: 'main.c', source: '#include "pico/stdlib.h"\n#include <stdio.h>\n\nint main(void) {\n    stdio_init_all();\n    while (true) {\n        puts("Hello from RP2350");\n        sleep_ms(1000);\n    }\n}\n' },
];

const espSources: StudioFile[] = [
  { path: 'CMakeLists.txt', source: 'cmake_minimum_required(VERSION 3.16)\nset(IDF_TARGET esp32s3)\ninclude($ENV{IDF_PATH}/tools/cmake/project.cmake)\nproject(boardpilot_firmware)\n' },
  { path: 'main/CMakeLists.txt', source: 'idf_component_register(SRCS "main.c" INCLUDE_DIRS ".")\n' },
  { path: 'main/main.c', source: '#include <stdio.h>\n\nvoid app_main(void) {\n    puts("Hello from ESP32-S3");\n}\n' },
];

export function projectTemplate(name: string, kind: ProjectKind, target: ProjectTarget): StudioProject {
  const framework = frameworkFor(kind, target);
  const files = framework === 'micropython' ? [{ path: 'main.py', source: 'def main():\n    print("Hello from MicroPython")\n\n\nif __name__ == "__main__":\n    main()\n' }]
    : framework === 'pico-sdk' ? picoSources : espSources;
  const entry = framework === 'micropython' ? 'main.py' : framework === 'pico-sdk' ? 'main.c' : 'main/main.c';
  return { name: projectName(name), kind, framework, target, entry, files: files.map((file) => ({ ...file })) };
}

export function decodeProject(json: string): StudioProject {
  if (json.length > MAX_ARCHIVE_JSON_LENGTH) throw new Error('Project archive is too large.');
  const value: unknown = JSON.parse(json);
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 ||
      !('name' in value) || typeof value.name !== 'string' ||
      !('kind' in value) || (value.kind !== 'micropython' && value.kind !== 'firmware') ||
      !('target' in value) || !('framework' in value) || !('entry' in value) || typeof value.entry !== 'string' ||
      !('files' in value) || !Array.isArray(value.files) || !value.files.length || value.files.length > MAX_FILES) {
    throw new Error('This archive does not contain a supported BoardPilot project.');
  }
  const target = studioTargets.find(({ value: id }) => id === value.target)?.value;
  if (!target) throw new Error('This project uses an unknown board target.');
  const framework = frameworkFor(value.kind, target);
  if (value.framework !== framework) throw new Error('The framework does not match the board and project type.');
  const names = new Set<string>();
  let size = 0;
  const files = value.files.map((file: unknown) => {
    if (!file || typeof file !== 'object' || !('path' in file) || typeof file.path !== 'string' ||
        !('source' in file) || typeof file.source !== 'string') throw new Error('Invalid project file.');
    const path = validateFilePath(file.path);
    const key = path.toLowerCase();
    if (names.has(key)) throw new Error('The project contains duplicate file names.');
    names.add(key);
    size += file.source.length;
    if (file.source.length > MAX_SOURCE_LENGTH || size > MAX_PROJECT_SOURCE_LENGTH) {
      throw new Error('Project source exceeds the size limit.');
    }
    return { path, source: file.source };
  });
  if (!files.some(({ path }) => path === value.entry)) throw new Error('The project entry file is missing.');
  return { name: projectName(value.name), kind: value.kind, target, framework, entry: value.entry, files };
}

export function encodeProject({ name, kind, target, framework, entry, files }: StudioProject) {
  return JSON.stringify({ version: 1, name, kind, target, framework, entry, files: files.map(({ path, source }) => ({ path, source })) });
}
