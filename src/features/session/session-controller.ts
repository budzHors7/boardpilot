import type { FirmwareInstallResult, UsbPermissionResult, UsbScanResult } from '../../../modules/boardpilot-usb';
import type { BoardProfileId } from '../boards/board-profiles';
import { FIRMWARE_CATALOG } from '../firmware/firmware-catalog';
import { waitForFirmwarePort } from '../firmware/firmware-flow';
import { handshake, ProtocolClient, ProtocolError, type ProtocolMethod } from '../protocol/frames';
import { createLineDecoder, encodeUtf8 } from '../protocol/line-decoder';
import { hasMicroPythonDescriptor } from '../usb/usb-device';
import { parseMicroPythonBanner, parseMicroPythonReply, type MicroPythonInfo } from './micropython-info';
import { MAX_MICROPYTHON_SCRIPT_BYTES, MicroPythonScriptRun } from './micropython-script';
import { isWaveshareGpio, parseRp2350Pin, parseRp2350System, reportsRp2350 } from './rp2350-diagnostics';
import { initialSession, reduceSession, type SessionAction } from './session-state';
import { SerialTrace } from './serial-trace';
import type { UsbBoardTransport, UsbTransportEvent } from './usb-transport';

type Port = Pick<UsbBoardTransport, 'connect' | 'disconnect' | 'write' | 'subscribe'> & {
  requestPermission(deviceId: number): Promise<UsbPermissionResult>;
};

type Installer = {
  scan(): Promise<UsbScanResult>;
  copy(profile: BoardProfileId, treeUri: string): Promise<FirmwareInstallResult>;
  cancel(): void;
};
type ActiveScript = { run: MicroPythonScriptRun; returning: boolean };

function describeError(error: unknown) {
  const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
    ? error.message : String(error);
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code : undefined;
  return { message, code };
}

export class BoardSessionController {
  readonly trace = new SerialTrace();
  private state = initialSession;
  private readonly listeners = new Set<() => void>();
  private operation = 0;
  private opening = false;
  private closing?: Promise<void>;
  private protocol?: ProtocolClient;
  private unsubscribePort?: () => void;
  private installing = false;
  private canceledInstall = false;
  private sawUnframedText = false;
  private readonly repl = createLineDecoder();
  private microPython?: MicroPythonInfo;
  private pendingRead?: { marker: string; timer: ReturnType<typeof setTimeout>; complete: (json?: string) => void };
  private replWrite?: symbol;
  private readId = 0;
  private activeScript?: ActiveScript;

  constructor(private readonly port?: Port, private readonly installer?: Installer) {}

  getState = () => this.state;

  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => { this.listeners.delete(callback); };
  };

  connect = async (deviceId: number, expectedProfile?: BoardProfileId) => {
    if (!this.installing) await this.open(deviceId, expectedProfile);
  };

  monitorSerial = async (deviceId: number) => {
    if (!this.installing) await this.open(deviceId, undefined, true);
  };

  readMicroPythonDetails = async () => {
    const state = this.state;
    const expression = "(lambda s:[s.name,tuple(s.version),getattr(s,'_machine','')])(__import__('sys').implementation)";
    const info = await this.readRepl('BPINFO', expression, parseMicroPythonReply);
    if (!info || state.status !== 'monitoring' || this.state.status !== 'monitoring' ||
        this.state.connection !== state.connection || this.closing) return false;
    this.recordMicroPythonInfo(info);
    return true;
  };

  sendMicroPythonLine = async (line: string) => {
    if (this.state.status !== 'monitoring' || !(this.state.microPython || this.state.microPythonUsb) || !this.canReadRepl() ||
        !line.trim() || /[\x00-\x1f\x7f]/.test(line)) return false;
    const bytes = encodeUtf8(line + '\r', 513);
    return bytes ? this.writeRepl(bytes, line) : false;
  };

  interruptMicroPython = async (sessionId: string) => {
    const { state } = this;
    if (state.status !== 'monitoring' || !(state.microPython || state.microPythonUsb) || state.connection.sessionId !== sessionId ||
        this.pendingRead || this.replWrite || this.closing) return false;
    if (!this.activeScript) return this.writeRepl(Uint8Array.of(3), 'Ctrl+C');
    try {
      return await this.activeScript.run.stop();
    } catch (error) {
      this.trace.log('repl', 'error', describeError(error).message, 'micropython-stop');
      return false;
    }
  };

  runMicroPythonScript = (file: string, source: string, expectedSessionId?: string): string | undefined => {
    const { state, port } = this;
    if (!port || state.status !== 'monitoring' || !(state.microPython || state.microPythonUsb)) {
      return 'Connect a board running MicroPython in Devices.';
    }
    if (expectedSessionId && state.connection.sessionId !== expectedSessionId) return 'The connected board changed. Try again.';
    if (!this.canReadRepl()) return 'Wait for the idle >>> prompt in Console.';
    if (!source.trim()) return 'The Python file is empty.';
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(source)) return 'The Python file contains unsupported control characters.';
    const bytes = encodeUtf8(source, MAX_MICROPYTHON_SCRIPT_BYTES);
    if (!bytes) return 'Use a UTF-8 Python file of 64 KiB or less.';
    const { connection, attempt } = state;
    const { sessionId } = connection;

    const report = (phase: 'sending' | 'running' | 'finished' | 'failed', message?: string) => {
      this.dispatch({ type: 'SCRIPT_STATUS', attempt, sessionId, script: { file, phase, message } });
    };
    const operation: ActiveScript = {
      returning: false,
      run: new MicroPythonScriptRun({
        write: async (chunk) => {
          if (this.activeScript !== operation || this.closing || this.state.status !== 'monitoring' ||
              this.state.connection !== connection) throw new Error('The USB session ended.');
          this.trace.push('TX', chunk, undefined, 'raw');
          if (await port.write(sessionId, chunk) !== chunk.length) throw new Error('USB only sent part of the script data.');
        },
        output: (chunk) => this.trace.push('RX', chunk, undefined, 'text'),
        running: () => report('running'),
        returning: () => {
          operation.returning = true;
          this.repl.reset();
          this.trace.resetFrames();
        },
      }),
    };
    this.activeScript = operation;
    this.repl.reset();
    this.trace.resetFrames();
    this.publishReplPrompt();
    report('sending');
    this.trace.log('repl', 'info', 'Sending ' + file + ' to MicroPython.');

    function resultMessage(ok: boolean) {
      return ok ? 'Script finished.' : 'Script stopped or exited with an exception. See the output below.';
    }
    const finish = (ok: boolean, message: string) => {
      if (this.activeScript !== operation) return;
      this.activeScript = undefined;
      report(ok ? 'finished' : 'failed', message);
      this.trace.log('repl', ok ? 'info' : 'warn', message, ok ? undefined : 'micropython-script');
      this.publishReplPrompt();
    };
    void operation.run.run(bytes).then((ok) => finish(ok, resultMessage(ok)))
      .catch((error: unknown) => finish(false, describeError(error).message));
  };

  readRp2350System = async () => {
    if (!this.isRp2350Repl()) return;
    const expression = "(lambda m:[m.freq(),__import__('gc').mem_free(),m.ADC(m.ADC.CORE_TEMP).read_u16() if hasattr(m.ADC,'CORE_TEMP') else None])(__import__('machine'))";
    return this.readRepl('BPSTAT', expression, (json) => parseRp2350System(JSON.parse(json)));
  };

  readRp2350Pin = async (gpio: number) => {
    if (!this.isRp2350Repl() || !isWaveshareGpio(gpio)) return;
    const expression = "(lambda p:[str(p),p.value() if ', mode=IN' in str(p) else None])(__import__('machine').Pin(" + gpio + '))';
    return this.readRepl('BPPIN', expression, (json) => parseRp2350Pin(JSON.parse(json), gpio));
  };

  private isRp2350Repl() {
    return this.state.status === 'monitoring' && reportsRp2350(this.state.microPython?.machine);
  }

  private canReadRepl() {
    return this.state.status === 'monitoring' && !this.closing &&
      !this.activeScript && !this.replWrite && !this.pendingRead && this.repl.hasPendingAscii('>>> ');
  }

  private async readRepl<T>(prefix: string, expression: string, decode: (json: string) => T | undefined) {
    if (!this.canReadRepl()) return;
    const marker = prefix + ++this.readId + ':';
    const command = "print('" + marker + "'+__import__('json').dumps(" + expression + '))\r';
    const bytes = encodeUtf8(command, 513);
    if (!bytes) return;
    const reply = new Promise<T | undefined>((resolve) => {
      this.pendingRead = {
        marker,
        timer: setTimeout(() => {
          this.trace.log('repl', 'warn', 'No reply to the MicroPython read. USB remains open.', 'micropython-timeout');
          this.finishReplRead();
        }, 2000),
        complete: (json) => {
          try {
            const value = json === undefined ? undefined : decode(json);
            if (json !== undefined && value === undefined) this.trace.log('repl', 'warn', 'The board returned an unsupported MicroPython reading.');
            resolve(value);
          } catch {
            this.trace.log('repl', 'warn', 'The board returned an invalid MicroPython reply.');
            resolve(undefined);
          }
        },
      };
    });
    this.trace.log('repl', 'info', 'Requested a reading from the idle MicroPython prompt.');
    if (!await this.writeRepl(bytes) && this.pendingRead?.marker === marker) this.finishReplRead();
    return reply;
  }

  private async writeRepl(bytes: Uint8Array, terminalLine?: string) {
    const { port, state } = this;
    if (!port || this.closing || state.status !== 'monitoring' || this.replWrite) return false;
    const write = Symbol();
    this.replWrite = write;
    this.repl.reset();
    this.publishReplPrompt();
    try {
      this.trace.push('TX', bytes, terminalLine);
      const written = await port.write(state.connection.sessionId, bytes);
      if (written !== bytes.length) throw new Error('USB wrote ' + written + ' of ' + bytes.length + ' bytes.');
      return this.replWrite === write;
    } catch (error) {
      this.trace.log('repl', 'error', describeError(error).message, 'micropython-write');
      return false;
    } finally {
      if (this.replWrite === write) {
        this.replWrite = undefined;
        this.publishReplPrompt();
      }
    }
  }

  installFirmware = async (profile: BoardProfileId, treeUri: string) => {
    const installer = this.installer;
    if (!installer || this.installing || this.opening || this.closing || !treeUri) return;
    const attempt = this.state.attempt + 1;
    this.dispatch({ type: 'UPDATE_STARTED', attempt, expectedProfile: profile });
    if (this.state.status !== 'updating') return;
    this.installing = true;
    this.canceledInstall = false;
    const operation = this.operation;
    this.trace.log('update', 'info', `Installing bundled firmware for ${profile}.`);
    try {
      this.resetRuntimeReadout();
      this.closeProtocol();
      await this.port?.disconnect();
      const before = await installer.scan();
      if (this.canceledInstall) {
        this.dispatch({ type: 'DISCONNECT', attempt });
        return;
      }
      const result = await installer.copy(profile, treeUri);
      this.trace.log('update', result.status === 'rejected' ? 'error' : result.status === 'indeterminate' ? 'warn' : 'info',
        result.status === 'rejected' ? result.reason : `UF2 transfer result: ${result.status}.`, result.status);
      if (result.status === 'canceled') {
        this.dispatch({ type: 'DISCONNECT', attempt });
        return;
      }
      if (result.status === 'rejected') {
        this.dispatch({ type: 'FAILED', attempt, reason: result.reason });
        return;
      }
      this.dispatch({ type: 'WRITE_ENDED', attempt, indeterminate: result.status === 'indeterminate' });
      const device = await waitForFirmwarePort(async () => {
        if (operation !== this.operation) throw new ProtocolError('disconnected', 'The update verification was interrupted.');
        return (await installer.scan()).devices;
      }, before.devices);
      this.trace.log('update', 'info', `RP2350 CDC returned as Android device ${device.deviceId}.`);
      if (operation === this.operation) await this.open(device.deviceId, profile);
    } catch (error) {
      const detail = describeError(error);
      this.trace.log('update', 'error', detail.message, detail.code);
      const reason = error instanceof ProtocolError ? error.message : 'Android could not complete the firmware update.';
      this.dispatch({ type: 'FAILED', attempt, reason });
    } finally {
      this.installing = false;
    }
  };

  cancelFirmwareInstall = () => {
    this.canceledInstall = true;
    this.installer?.cancel();
  };

  prepareFirmware = async (profile: BoardProfileId) => {
    const { state, protocol } = this;
    if (state.status !== 'ready' || state.identity.boardId !== profile ||
        !state.identity.capabilities['firmware.uf2'] || !protocol) return false;
    try {
      this.trace.log('firmware', 'info', 'Sending firmware.prepare.');
      const result = await protocol.request('firmware.prepare');
      this.trace.log('firmware', 'info', `firmware.prepare replied: ${String(result.rebootingTo)}.`);
      return result.rebootingTo === 'bootsel';
    } catch (error) {
      const detail = describeError(error);
      this.trace.log('firmware', 'error', `firmware.prepare: ${detail.message}`, detail.code);
      return false;
    }
  };

  private async open(deviceId: number, expectedProfile?: BoardProfileId, monitor = false) {
    const port = this.port;
    if (!port || this.opening || this.closing ||
        ['ready', 'monitoring', 'updating'].includes(this.state.status)) return;
    const operation = ++this.operation;
    const attempt = this.state.attempt + 1;
    let stage: 'permission' | 'usb' | 'firmware' = 'permission';
    let lastMethod: ProtocolMethod | undefined;
    this.sawUnframedText = false;
    this.resetRuntimeReadout();
    this.opening = true;
    this.unsubscribePort ??= port.subscribe(this.onPortEvent);
    try {
      this.dispatch({ type: 'REQUEST_PERMISSION', attempt, deviceId, expectedProfile });
      this.trace.log('permission', 'info', `Attempt ${attempt}, Android device ${deviceId}, ${monitor ? 'serial monitor' : 'BoardPilot verification'}.`);
      const permission = await port.requestPermission(deviceId);
      if (operation !== this.operation) return;
      this.trace.log('permission', permission.status === 'granted' ? 'info' : 'warn',
        `Android returned ${permission.status} for device ${permission.deviceId}.`, permission.status);
      if (permission.status !== 'granted' || permission.deviceId !== deviceId) {
        throw new ProtocolError(
          permission.status === 'denied' ? 'permission-denied' : 'device-unavailable',
          'USB permission could not be granted for this device.',
        );
        }
      this.dispatch({ type: 'PERMISSION_GRANTED', attempt, deviceId });
      const microPythonUsb = !!permission.device && hasMicroPythonDescriptor(permission.device);
      monitor ||= !expectedProfile && !this.state.verifyingUpdate && microPythonUsb;
      stage = 'usb';
      this.trace.log('usb', 'info', 'Opening USB CDC at 115200 baud, 8N1.');
      const connection = await port.connect(deviceId);
      if (operation !== this.operation) return;
      const vid = connection.vendorId?.toString(16).padStart(4, '0') ?? '?';
      const pid = connection.productId?.toString(16).padStart(4, '0') ?? '?';
      this.trace.log('usb', 'info',
        `CDC active. VID ${vid}, PID ${pid}, port ${connection.portIndex ?? '?'}/${connection.portCount ?? '?'}, session ${connection.sessionId}.`);
      this.dispatch({ type: 'PORT_OPEN', attempt, deviceId, connection, monitor, microPythonUsb: monitor && microPythonUsb });
      if (monitor) {
        this.publishRuntimeReadout();
        this.publishReplPrompt();
        this.trace.log('usb', 'info', 'USB serial monitor active.');
        return;
      }
      stage = 'firmware';
      const client = new ProtocolClient(async (bytes) => {
        this.trace.push('TX', bytes);
        const written = await port.write(connection.sessionId, bytes);
        if (written !== bytes.length) {
          throw new ProtocolError('write-failed', `USB wrote ${written} of ${bytes.length} request bytes.`);
        }
      });
      this.protocol = client;
      const request: ProtocolClient['request'] = async (method, params, timeoutMs = 1500) => {
        lastMethod = method;
        const started = Date.now();
        this.trace.log('firmware', 'info', `Sending ${method}. Reply deadline ${timeoutMs} ms.`);
        try {
          const result = await client.request(method, params, timeoutMs);
          this.trace.log('firmware', 'info', `${method} replied after ${Date.now() - started} ms.`);
          return result;
        } catch (error) {
          const detail = describeError(error);
          this.trace.log('firmware', 'warn', `${method} after ${Date.now() - started} ms: ${detail.message}`, detail.code);
          throw error;
        }
      };
      const identity = await handshake({ request }, this.state.expectedProfile);
      const firmware = await request('firmware.status');
      if (operation !== this.operation) return;
      if (firmware.boardId !== identity.boardId || firmware.firmware !== identity.firmware ||
          firmware.flashBytes !== identity.flashBytes) {
        throw new ProtocolError('firmware-status',
          `firmware.status disagrees with hello (${identity.boardId}, v${identity.firmware}, ${identity.flashBytes} bytes). See Console for the reply.`);
      }
      const expected = FIRMWARE_CATALOG.find((entry) => entry.profileId === this.state.expectedProfile);
      if (this.state.copyOutcome && expected?.manifest.version !== identity.firmware) {
        throw new ProtocolError('firmware-version',
          `Board reports v${identity.firmware}; the selected update is v${expected?.manifest.version ?? 'unknown'}.`);
      }
      this.trace.log('firmware', 'info', `Verified ${identity.boardId}, firmware v${identity.firmware}, ${identity.flashBytes} bytes of flash.`);
      this.dispatch({ type: 'IDENTIFIED', attempt, deviceId, sessionId: connection.sessionId, identity });
    } catch (error) {
      if (operation !== this.operation) return;
      const detail = describeError(error);
      const serialOnly = stage === 'firmware' && lastMethod === 'hello' &&
        detail.code === 'timeout' && this.sawUnframedText;
      const reason = serialOnly ? 'serial-only-firmware'
        : error instanceof ProtocolError ? error.code : 'connection-failed';
      this.trace.log(stage, 'error',
        serialOnly ? 'USB returned plain text while hello waited for a BoardPilot reply. The installed firmware version is unverified.'
          : detail.message, serialOnly ? reason : detail.code ?? reason);
      if (this.getState().status === 'identifying') {
        this.closeProtocol(false);
        this.dispatch({ type: 'VERIFICATION_FAILED', attempt, reason });
        this.publishRuntimeReadout();
        this.publishReplPrompt();
        this.trace.log('usb', 'info', 'USB CDC stays open for serial monitoring until you disconnect.');
      } else {
        this.closeProtocol();
        this.dispatch({ type: 'FAILED', attempt, reason });
      }
    } finally {
      this.opening = false;
    }
  }

  disconnect = (): Promise<void> => {
    if (this.closing) return this.closing;
    this.operation += 1;
    this.resetRuntimeReadout();
    if (this.installing) this.cancelFirmwareInstall();
    this.closeProtocol();
    const attempt = this.state.attempt;
    this.closing = Promise.resolve(this.port?.disconnect()).then(() => {
      this.trace.log('usb', 'info', 'USB CDC closed.');
      this.dispatch({ type: 'DISCONNECT', attempt });
    }).catch((error: unknown) => {
      const detail = describeError(error);
      this.trace.log('usb', 'error', detail.message, detail.code ?? 'close-timeout');
      this.dispatch({ type: 'FAILED', attempt, reason: 'close-timeout' });
    }).finally(() => {
      this.closing = undefined;
    });
    return this.closing;
  };

  dispose = () => {
    this.cancelFirmwareInstall();
    this.unsubscribePort?.();
    this.unsubscribePort = undefined;
    void this.disconnect();
  };

  private onPortEvent = (event: UsbTransportEvent) => {
    if (event.type === 'data') {
      const script = this.activeScript;
      if (script && !script.returning) {
        this.trace.push('RX', event.bytes, undefined, 'raw');
        script.run.receive(event.bytes);
        return;
      }
      if (this.trace.push('RX', event.bytes) && !this.sawUnframedText) {
        this.sawUnframedText = true;
        this.trace.log('usb', 'info', 'Received printable serial text. See Console → Terminal.');
      }
      this.protocol?.receive(event.bytes);
      if (!this.closing && (this.state.status === 'connecting' || this.state.status === 'monitoring' ||
          this.state.status === 'identifying')) {
        this.repl.push(event.bytes, this.onReplLine);
        this.publishReplPrompt();
      }
      return;
    }
    if (event.type === 'error') {
      this.resetRuntimeReadout();
      const detail = describeError(event.error);
      this.trace.log('usb', 'error', detail.message, detail.code ?? 'read-failed');
      this.closeProtocol();
      this.dispatch({ type: 'FAILED', attempt: this.state.attempt, reason: 'read-failed' });
      return;
    }
    const session = this.state;
    if (this.closing || (session.status !== 'identifying' && session.status !== 'ready' && session.status !== 'monitoring') ||
        event.state.sessionId !== session.connection.sessionId) return;
    this.trace.log('usb', event.state.state === 'error' ? 'error' : 'info',
      `Native serial state: ${event.state.state}, device ${event.state.deviceId}, session ${event.state.sessionId}.`,
      event.state.reason);
    if (event.state.state === 'error') {
      this.resetRuntimeReadout();
      this.closeProtocol();
      this.dispatch({ type: 'FAILED', attempt: session.attempt, reason: event.state.reason ?? 'connection-failed' });
    } else if (event.state.state === 'disconnected') {
      this.resetRuntimeReadout();
      this.closeProtocol();
      if (event.state.reason === 'device-detached' || event.state.reason === 'listener-removed') {
        this.dispatch({ type: 'DETACHED', attempt: session.attempt });
      }
    }
  };

  private onReplLine = (line: string) => {
    const marker = this.pendingRead?.marker;
    if (marker && line.startsWith(marker)) {
      this.finishReplRead(line.slice(marker.length));
      return;
    }
    const info = parseMicroPythonBanner(line);
    if (info) this.recordMicroPythonInfo(info);
  };

  private recordMicroPythonInfo(info: MicroPythonInfo) {
    this.microPython = info;
    this.trace.log('firmware', 'info', 'MicroPython ' + info.version + ' · ' + info.machine);
    this.publishRuntimeReadout();
  }

  private publishReplPrompt() {
    const { state } = this;
    if (state.status === 'monitoring') {
      this.dispatch({ type: 'REPL_PROMPT', attempt: state.attempt, ready: this.canReadRepl() });
    }
  }

  private publishRuntimeReadout() {
    const { state, microPython } = this;
    if (state.status === 'monitoring' && microPython) {
      this.dispatch({ type: 'MICROPYTHON_REPORTED', attempt: state.attempt, sessionId: state.connection.sessionId, info: microPython });
    }
  }

  private finishReplRead(json?: string) {
    const pending = this.pendingRead;
    clearTimeout(pending?.timer);
    this.pendingRead = undefined;
    pending?.complete(json);
    this.publishReplPrompt();
  }

  private resetRuntimeReadout() {
    this.activeScript?.run.cancel();
    this.activeScript = undefined;
    this.repl.reset();
    this.replWrite = undefined;
    this.finishReplRead();
    this.microPython = undefined;
  }

  private closeProtocol(resetTrace = true) {
    this.protocol?.close();
    this.protocol = undefined;
    if (resetTrace) this.trace.resetFrames();
  }

  private dispatch(action: SessionAction) {
    const state = reduceSession(this.state, action);
    if (state === this.state) return;
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
