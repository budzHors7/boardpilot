import type { UsbSerialDataEvent, UsbSerialStateEvent } from './BoardPilotUsbModule';

interface SerialReader {
  listenerCount(name: 'onSerialData'): number;
  pullSerialData(sessionId: string, sequence: number, token: string, target: Uint8Array): number;
  acknowledgeSerialData(sessionId: string, sequence: number, token: string): Promise<boolean>;
}

interface SerialCommands {
  writeSession(sessionId: string, data: Uint8Array): Promise<number>;
  disconnectSession(sessionId: string): Promise<void>;
}

/** Keep this handle with the connect result, including across awaits and reconnects. */
export function bindSerialSession(native: SerialCommands, sessionId: string) {
  return {
    write: (data: Uint8Array) => native.writeSession(sessionId, data),
    disconnect: () => native.disconnectSession(sessionId),
  };
}

export function createSerialDeliveryGate() {
  let attempt = 0;
  let sessionId: string | undefined;
  let stateSequence = 0;
  let dataSequence = 0;
  let terminal = false;

  return {
    begin(): number {
      sessionId = undefined;
      stateSequence = 0;
      dataSequence = 0;
      terminal = false;
      return ++attempt;
    },
    async activate(id: string, connectAttempt: number, activateNative: (id: string) => Promise<boolean>): Promise<boolean> {
      if (connectAttempt !== attempt || sessionId !== undefined || terminal) return false;
      // The reader can deliver its first bytes before the native promise continuation runs.
      sessionId = id;
      let started = false;
      try {
        started = await activateNative(id);
        return started && connectAttempt === attempt && sessionId === id && !terminal;
      } finally {
        if (!started && connectAttempt === attempt) {
          sessionId = undefined;
          terminal = true;
        }
      }
    },
    acceptState(event: UsbSerialStateEvent): boolean {
      if (event.sessionId !== sessionId || event.stateSequence <= stateSequence) return false;
      const ending = event.state === 'disconnected' || event.state === 'error';
      if (terminal && !ending) return false;
      stateSequence = event.stateSequence;
      if (ending) terminal = true;
      return true;
    },
    async consumeData(
      event: UsbSerialDataEvent,
      consume: (data: Uint8Array) => void | Promise<void>,
      native: SerialReader,
    ): Promise<void> {
      if (terminal || event.sessionId !== sessionId || event.sequence <= dataSequence ||
          native.listenerCount('onSerialData') === 0) return;
      const { sequence, ackToken, byteLength } = event;
      if (!Number.isInteger(byteLength) || byteLength < 1 || byteLength > 4096) return;
      const bytes = new Uint8Array(byteLength);
      if (native.pullSerialData(event.sessionId, sequence, ackToken, bytes) !== byteLength) return;
      dataSequence = sequence;
      try {
        await consume(bytes);
      } finally {
        // A synchronous parser throw bypasses the await above. Always leave dispatch first.
        await Promise.resolve();
        await native.acknowledgeSerialData(event.sessionId, sequence, ackToken);
      }
    },
  };
}
