export type MicroPythonInfo = { version: string; machine: string; source: 'banner' | 'repl' };

export function parseMicroPythonBanner(line: string): MicroPythonInfo | undefined {
  const match = /^MicroPython v(\d+\.\d+\.\d+(?:[-+.][\w.+-]+)?) on \d{4}-\d{2}-\d{2}; (.{1,160})$/.exec(line);
  if (match && !/[\x00-\x1f\x7f]/.test(match[2])) {
    return { version: match[1], machine: match[2], source: 'banner' };
  }
}

export function parseMicroPythonReply(json: string): MicroPythonInfo | undefined {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value) || value.length !== 3 || value[0] !== 'micropython') return;
    const [, version, machine] = value;
    if (!Array.isArray(version) || (version.length !== 3 && version.length !== 4) ||
        !version.slice(0, 3).every((part) => Number.isSafeInteger(part) && part >= 0) ||
        typeof machine !== 'string' || !machine.trim() || machine.length > 160 ||
        /[\x00-\x1f\x7f]/.test(machine)) return;
    const suffix = version[3];
    if (suffix !== undefined && (typeof suffix !== 'string' || !/^[\w.+-]{0,40}$/.test(suffix))) return;
    return { version: version.slice(0, 3).join('.') + (suffix ? '-' + suffix : ''), machine, source: 'repl' };
  } catch {
    return undefined;
  }
}
