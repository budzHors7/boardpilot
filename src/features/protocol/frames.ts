import { BOARD_PROFILES, type BoardProfileId } from '../boards/board-profiles';
import { createLineDecoder, encodeUtf8, MAX_FRAME_BYTES } from './line-decoder';

export type ProtocolMethod = 'hello' | 'capabilities.get' | 'state.get' | 'firmware.status' | 'firmware.prepare';
export type ProtocolResult = Record<string, unknown>;

type BoardCapabilities = {
  capabilities: { 'led.rgb': boolean; 'usb.pio': boolean; 'firmware.uf2': boolean };
  resources: { nativeUsbRole: 'device'; pioUsbRole: 'inactive' };
  maxFrameBytes: typeof MAX_FRAME_BYTES;
};

export type BoardIdentity = BoardCapabilities & {
  chip: 'RP2350A';
  boardId: BoardProfileId;
  boardRevision: string | null;
  firmware: string;
  flashBytes: number;
  transports: ['usb'];
};

type ProtocolResponse =
  | { id: string; ok: true; result: ProtocolResult }
  | { id: string; ok: false; error: { code: string; message: string } };

export class ProtocolError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'ProtocolError';
  }
}

function object(value: unknown): value is ProtocolResult {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

export function parseResponse(value: unknown): ProtocolResponse | null {
  if (!object(value) || value.v !== 1 || !boundedText(value.id, 64)) return null;
  if (value.ok === true && object(value.result)) {
    return { id: value.id, ok: true, result: value.result };
  }
  if (value.ok === false && object(value.error) &&
      boundedText(value.error.code, 64) && boundedText(value.error.message, 256)) {
    return { id: value.id, ok: false, error: { code: value.error.code, message: value.error.message } };
  }
  return null;
}

function parseCapabilities(value: unknown): BoardCapabilities | null {
  if (!object(value) || !object(value.resources) || !object(value.capabilities)) return null;
  const { capabilities, resources, maxFrameBytes } = value;
  const led = capabilities['led.rgb'];
  const pio = capabilities['usb.pio'];
  const uf2 = capabilities['firmware.uf2'];
  if (typeof led !== 'boolean' || typeof pio !== 'boolean' || typeof uf2 !== 'boolean' ||
      resources.nativeUsbRole !== 'device' || resources.pioUsbRole !== 'inactive' ||
      maxFrameBytes !== MAX_FRAME_BYTES) return null;
  return {
    capabilities: { 'led.rgb': led, 'usb.pio': pio, 'firmware.uf2': uf2 },
    resources: { nativeUsbRole: 'device', pioUsbRole: 'inactive' },
    maxFrameBytes,
  };
}

export function parseIdentity(value: unknown, expectedProfile?: BoardProfileId): BoardIdentity | null {
  if (!object(value)) return null;
  const profile = BOARD_PROFILES.find(({ id }) => id === value.boardId);
  const capabilities = parseCapabilities(value);
  const { boardRevision, firmware, transports } = value;
  if (!profile || (expectedProfile && profile.id !== expectedProfile) || !capabilities ||
      value.chip !== profile.chip || value.flashBytes !== profile.flashBytes ||
      (boardRevision !== null && !boundedText(boardRevision, 64)) || !boundedText(firmware, 64) ||
      !Array.isArray(transports) || transports.length !== 1 || transports[0] !== 'usb') return null;
  return {
    boardId: profile.id,
    chip: profile.chip,
    flashBytes: profile.flashBytes,
    boardRevision,
    firmware,
    transports: ['usb'],
    ...capabilities,
  };
}

function encodeFrame(frame: string): Uint8Array {
  const bytes = encodeUtf8(frame, MAX_FRAME_BYTES);
  if (!bytes) throw new ProtocolError('frame_too_large', 'Request exceeds 4096 bytes.');
  return bytes;
}

type Pending = {
  resolve: (result: ProtocolResult) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class ProtocolClient {
  private readonly decoder = createLineDecoder();
  private readonly pending = new Map<string, Pending>();
  private nextId = 0;
  private closed = false;

  constructor(private readonly send: (data: Uint8Array) => Promise<unknown>) {}

  async request(method: ProtocolMethod, params: ProtocolResult = {}, timeoutMs = 1500): Promise<ProtocolResult> {
    if (this.closed) throw new ProtocolError('disconnected', 'The board session closed.');
    if (this.pending.size >= 8) throw new ProtocolError('busy', 'Too many pending requests.');
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('Invalid request timeout.');
    const id = (++this.nextId).toString(36);
    const frame = JSON.stringify({ v: 1, id, method, params }) + '\n';
    if (frame.length > MAX_FRAME_BYTES) throw new ProtocolError('frame_too_large', 'Request exceeds 4096 bytes.');
    const data = encodeFrame(frame);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(id, new ProtocolError('timeout', 'The board did not respond.')), timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        void this.send(data).catch((error: unknown) => this.fail(id, error));
      } catch (error) {
        this.fail(id, error);
      }
    });
  }

  receive(bytes: Uint8Array) {
    if (this.closed) return;
    this.decoder.push(bytes, (line) => {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        return;
      }
      const response = parseResponse(value);
      if (!response) return;
      const pending = this.take(response.id);
      if (!pending) return;
      if (response.ok) pending.resolve(response.result);
      else pending.reject(new ProtocolError(response.error.code, response.error.message));
    });
  }

  close() {
    this.closed = true;
    this.decoder.reset();
    for (const id of this.pending.keys()) {
      this.fail(id, new ProtocolError('disconnected', 'The board session closed.'));
    }
  }

  private fail(id: string, error: unknown) {
    this.take(id)?.reject(error);
  }

  private take(id: string) {
    const pending = this.pending.get(id);
    if (pending) {
      this.pending.delete(id);
      clearTimeout(pending.timer);
    }
    return pending;
  }
}

export async function handshake(client: Pick<ProtocolClient, 'request'>, expectedProfile?: BoardProfileId): Promise<BoardIdentity> {
  const identity = parseIdentity(await client.request('hello'), expectedProfile);
  if (!identity) throw new ProtocolError('identity', 'The board identity did not match a supported profile.');
  const reported = parseCapabilities(await client.request('capabilities.get'));
  if (!reported || reported.capabilities['led.rgb'] !== identity.capabilities['led.rgb'] ||
      reported.capabilities['usb.pio'] !== identity.capabilities['usb.pio'] ||
      reported.capabilities['firmware.uf2'] !== identity.capabilities['firmware.uf2']) {
    throw new ProtocolError('identity', 'The board reported inconsistent capabilities.');
  }
  return identity;
}
