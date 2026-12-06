const END = 4;
const ACK = 1;
const rawPrompt = 'raw REPL; CTRL-B to exit\r\n>';
const replyTimeout = 2500;
export const MAX_MICROPYTHON_SCRIPT_BYTES = 64 * 1024;

type ScriptPort = {
  write: (bytes: Uint8Array) => Promise<void>;
  output: (bytes: Uint8Array) => void;
  running: () => void;
  returning: () => void;
};

export class MicroPythonScriptRun {
  private incoming: Uint8Array[] = [];
  private buffered = 0;
  private wake?: () => void;
  private fault?: Error;
  private executing = false;
  private stopping?: Promise<void>;

  constructor(private readonly port: ScriptPort) {}

  receive(bytes: Uint8Array) {
    if (this.fault || !bytes.length) return;
    if (this.buffered + bytes.length > MAX_MICROPYTHON_SCRIPT_BYTES) {
      this.cancel('USB output exceeded the script receive buffer.');
      return;
    }
    this.incoming.push(bytes);
    this.buffered += bytes.length;
    this.wake?.();
  }

  cancel(message = 'The USB session ended.') {
    this.fault ??= new Error(message);
    this.incoming = [];
    this.buffered = 0;
    this.wake?.();
  }

  async stop() {
    if (!this.executing || this.fault || this.stopping) return false;
    const stopping = this.send(3);
    this.stopping = stopping;
    try {
      await stopping;
      return true;
    } finally {
      this.stopping = undefined;
    }
  }

  async run(source: Uint8Array) {
    // Enter from an idle friendly prompt without interrupting or resetting the board.
    await this.send(1);
    await this.expectRawPrompt();
    await this.send(5, 65, 1);
    const reply = String.fromCharCode(await this.byte(), await this.byte());
    if (reply === 'R\x00' || reply === 'ra') {
      if (reply === 'ra') await this.expectRawPrompt(reply);
      await this.leaveRaw();
      throw new Error('This MicroPython firmware does not support raw-paste execution.');
    }
    if (reply !== 'R\x01') throw new Error('MicroPython did not accept raw-paste mode.');
    const window = (await this.byte()) | ((await this.byte()) << 8);
    if (!window) throw new Error('MicroPython supplied an invalid upload window.');

    let credit = window;
    let cursor = 0;
    let endedEarly = false;
    while (cursor < source.length) {
      while (!credit || this.buffered) {
        const response = await this.byte();
        if (response === END) {
          endedEarly = true;
          break;
        }
        if (response !== ACK) throw new Error('Unexpected data during script upload.');
        credit += window;
      }
      if (endedEarly) break;
      const chunk = source.subarray(cursor, cursor + Math.min(credit, 1024));
      await this.port.write(chunk);
      cursor += chunk.length;
      credit -= chunk.length;
    }
    // Acknowledge an early end, or end transmission after the full source was sent.
    await this.send(END);
    if (!endedEarly) {
      let response = await this.byte();
      while (response === ACK) response = await this.byte();
      if (response !== END) throw new Error('MicroPython did not acknowledge the script.');
    }

    this.executing = !endedEarly;
    if (this.executing) this.port.running();
    try {
      await this.readOutput();
      const reportedError = await this.readOutput();
      if (await this.byte() !== 62) throw new Error('MicroPython did not return to the raw prompt.');
      this.executing = false;
      await this.stopping?.catch(() => undefined);
      await this.leaveRaw();
      return !endedEarly && !reportedError;
    } finally {
      this.executing = false;
    }
  }

  private async expectRawPrompt(prefix = '') {
    let banner = prefix;
    while (banner.length < 128) {
      banner += String.fromCharCode(await this.byte());
      if (banner.endsWith(rawPrompt)) return;
    }
    throw new Error('MicroPython did not enter the raw prompt.');
  }

  private leaveRaw() {
    this.port.returning();
    return this.send(2);
  }

  private send(...bytes: number[]) {
    return this.port.write(Uint8Array.of(...bytes));
  }

  private async byte() {
    return (await this.take(1, replyTimeout))[0];
  }

  private async readOutput() {
    let nonempty = false;
    // Script output may pause indefinitely. The user can interrupt it or detach.
    while (true) {
      const chunk = await this.take(MAX_MICROPYTHON_SCRIPT_BYTES);
      const end = chunk.indexOf(END);
      const output = end < 0 ? chunk : chunk.subarray(0, end);
      if (output.length) {
        nonempty = true;
        this.port.output(output);
      }
      if (end >= 0) {
        this.port.output(Uint8Array.of(10));
        const remainder = chunk.subarray(end + 1);
        if (remainder.length) {
          this.incoming.unshift(remainder);
          this.buffered += remainder.length;
        }
        return nonempty;
      }
    }
  }

  private async take(limit: number, timeout?: number) {
    if (!this.buffered && !this.fault) {
      await new Promise<void>((resolve, reject) => {
        const timer = timeout === undefined ? undefined : setTimeout(() => {
          this.wake = undefined;
          reject(new Error('Timed out waiting for MicroPython.'));
        }, timeout);
        this.wake = () => {
          clearTimeout(timer);
          this.wake = undefined;
          resolve();
        };
      });
    }
    if (this.fault) throw this.fault;
    const chunk = this.incoming[0];
    const count = Math.min(limit, chunk.length);
    this.buffered -= count;
    if (count === chunk.length) this.incoming.shift();
    else this.incoming[0] = chunk.subarray(count);
    return chunk.subarray(0, count);
  }
}
