import { createLineDecoder } from '../protocol/line-decoder';

type Direction = 'RX' | 'TX';
type TraceRow = { id: number; time: string; direction: Direction; text: string; byteLength?: number };
type DebugStage = 'permission' | 'usb' | 'firmware' | 'update' | 'repl';
type DebugRow = {
  id: number;
  time: string;
  stage: DebugStage;
  level: 'info' | 'warn' | 'error';
  text: string;
  code?: string;
};
type TraceSnapshot = {
  raw: readonly TraceRow[];
  protocol: readonly TraceRow[];
  serialText: readonly TraceRow[];
  debug: readonly DebugRow[];
};

const capacity = 32;
const rawPreview = 128;
const linePreview = 600;

function isPrintable(line: string) {
  for (let i = 0; i < line.length; i += 1) {
    const code = line.charCodeAt(i);
    if ((code < 32 && code !== 9) || code === 127) return false;
  }
  return line.trim().length > 0;
}

export class SerialTrace {
  private snapshot: TraceSnapshot = { raw: [], protocol: [], serialText: [], debug: [] };
  private readonly decoders = { RX: createLineDecoder(), TX: createLineDecoder() };
  private readonly listeners = new Set<() => void>();
  private sequence = 0;

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  push(direction: Direction, bytes: Uint8Array, terminalLine?: string, capture: 'both' | 'raw' | 'text' = 'both') {
    const time = this.time();
    const text = Array.from(bytes.subarray(0, rawPreview), (byte) => byte.toString(16).padStart(2, '0')).join(' ').toUpperCase();
    const raw = capture === 'text' ? this.snapshot.raw
      : [...this.snapshot.raw.slice(1 - capacity), { id: ++this.sequence, time, direction, text, byteLength: bytes.length }];
    if (capture === 'raw') {
      this.publish({ ...this.snapshot, raw });
      return false;
    }
    let protocol = this.snapshot.protocol;
    let serialText = terminalLine === undefined ? this.snapshot.serialText
      : [...this.snapshot.serialText.slice(1 - capacity), { id: ++this.sequence, time, direction, text: terminalLine }];
    let plainText = false;
    this.decoders[direction].push(bytes, (line) => {
      const preview = line.length > linePreview ? line.slice(0, linePreview) + '…' : line;
      const row = { id: ++this.sequence, time, direction, text: preview };
      let frame: unknown;
      if (line.trimStart().startsWith('{')) {
        try { frame = JSON.parse(line); } catch { /* The terminal also carries free-form text. */ }
      }
      if (typeof frame === 'object' && frame !== null && 'v' in frame && frame.v === 1 &&
          'id' in frame && typeof frame.id === 'string') {
        protocol = [...protocol.slice(1 - capacity), row];
      } else if (direction === 'RX' && isPrintable(line) && !/^(?:print\(')?BP(?:INFO|STAT|PIN)\d+:/.test(line)) {
        serialText = [...serialText.slice(1 - capacity), row];
        if (!line.trimStart().startsWith('{')) plainText = true;
      }
    });
    this.publish({ ...this.snapshot, raw, protocol, serialText });
    return plainText;
  }

  log(stage: DebugStage, level: DebugRow['level'], text: string, code?: string) {
    const row = { id: ++this.sequence, time: this.time(), stage, level, text: text.slice(0, linePreview), code };
    this.publish({ ...this.snapshot, debug: [...this.snapshot.debug.slice(-95), row] });
  }

  resetFrames() {
    this.decoders.RX.reset();
    this.decoders.TX.reset();
  }

  clear = () => {
    this.resetFrames();
    this.publish({ raw: [], protocol: [], serialText: [], debug: [] });
  };

  private time() {
    return new Date().toISOString().slice(11, 23);
  }

  private publish(snapshot: TraceSnapshot) {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}
