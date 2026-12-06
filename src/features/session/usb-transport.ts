import type NativeUsb from '../../../modules/boardpilot-usb/src/BoardPilotUsbModule';
import type { UsbConnectionInfo, UsbSerialStateEvent } from '../../../modules/boardpilot-usb/src/BoardPilotUsbModule';
import { bindSerialSession, createSerialDeliveryGate } from '../../../modules/boardpilot-usb/src/serial-delivery';
import { ProtocolError } from '../protocol/frames';

type UsbNative = Pick<NonNullable<typeof NativeUsb>,
  'addListener' | 'listenerCount' | 'connect' | 'activateSession' | 'pullSerialData' |
  'acknowledgeSerialData' | 'writeSession' | 'disconnectSession'>;

export type UsbTransportEvent =
  | { type: 'data'; bytes: Uint8Array }
  | { type: 'state'; state: UsbSerialStateEvent }
  | { type: 'error'; error: unknown };

type Subscriber = (event: UsbTransportEvent) => void;

export class UsbBoardTransport {
  private readonly gate = createSerialDeliveryGate();
  private readonly subscribers = new Set<Subscriber>();
  private readonly subscriptions: { remove(): void }[] = [];
  private session?: ReturnType<typeof bindSerialSession> & { id: string };
  private opening?: Promise<UsbConnectionInfo>;
  private closing?: Promise<void>;
  private cancelled = false;
  private live = false;

  constructor(private readonly native: UsbNative) {}

  subscribe(listener: Subscriber): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  connect(deviceId: number): Promise<UsbConnectionInfo> {
    if (this.session || this.opening || this.closing) {
      return Promise.reject(new ProtocolError('busy', 'Close the current USB connection first.'));
    }
    this.cancelled = false;
    this.opening = this.open(deviceId).finally(() => { this.opening = undefined; });
    return this.opening;
  }

  async disconnect(): Promise<void> {
    this.cancelled = true;
    this.live = false;
    if (this.opening) await this.opening.catch(() => undefined);
    await this.closePort();
  }

  write(sessionId: string, bytes: Uint8Array): Promise<number> {
    if (!this.live || this.session?.id !== sessionId) {
      return Promise.reject(new ProtocolError('disconnected', 'The board session closed.'));
    }
    return this.session.write(bytes);
  }

  private async open(deviceId: number): Promise<UsbConnectionInfo> {
    const attempt = this.gate.begin();
    try {
      this.subscriptions.push(this.native.addListener('onSerialStateChanged', (state) => {
        if (!this.gate.acceptState(state)) return;
        if (state.state === 'disconnected' || state.state === 'error') {
          this.live = false;
          if (state.reason !== 'close-timeout') {
            this.session = undefined;
            this.removeListeners();
          }
        }
        this.emit({ type: 'state', state });
      }));
      this.subscriptions.push(this.native.addListener('onSerialData', (notice) => {
        const source = this.session;
        if (!source || this.cancelled) return;
        void this.gate.consumeData(notice, (bytes) => this.emit({ type: 'data', bytes }), this.native)
          .catch((error: unknown) => {
            if (this.session === source) this.emit({ type: 'error', error });
          });
      }));
      const connection = await this.native.connect(deviceId, { baudRate: 115200 });
      this.session = { id: connection.sessionId, ...bindSerialSession(this.native, connection.sessionId) };
      if (this.cancelled || !await this.gate.activate(connection.sessionId, attempt, (id) => this.native.activateSession(id)) ||
          this.cancelled || !this.session) {
        throw new ProtocolError('disconnected', 'The USB port closed before activation.');
      }
      this.live = true;
      return connection;
    } catch (error) {
      await this.closePort();
      throw error;
    }
  }

  private closePort(): Promise<void> {
    if (this.closing) return this.closing;
    const session = this.session;
    if (!session) {
      this.removeListeners();
      return Promise.resolve();
    }
    this.closing = session.disconnect().then(() => {
      this.session = undefined;
      this.removeListeners();
    }).finally(() => {
      this.closing = undefined;
    });
    return this.closing;
  }

  private emit(event: UsbTransportEvent) {
    for (const listener of this.subscribers) listener(event);
  }

  private removeListeners() {
    for (const subscription of this.subscriptions.splice(0)) subscription.remove();
  }
}
