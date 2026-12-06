/// <reference types="node" />

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';

export async function withPublicationLock(root: string, run: () => Promise<void>) {
  // The OS releases the loopback listener if the verifier is terminated.
  const canonical = realpathSync(root);
  const identity = process.platform === 'win32' ? canonical.toLowerCase() : canonical;
  const port = 16000 + createHash('sha256').update(identity).digest().readUInt16BE() % 16000;
  const server = createServer((connection) => connection.destroy());
  try {
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      throw Error('Firmware publication is already running or its local lock port is in use', { cause: error });
    }
    throw error;
  }
  try {
    await run();
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

type ReleaseDirectories = { artifacts: string; assets: string };
type PreviousRelease = Record<keyof ReleaseDirectories, boolean>;
const releaseKeys = ['artifacts', 'assets'] as const;

export function releasePublication(build: string, directories: ReleaseDirectories) {
  const transaction = join(build, 'release-transaction');
  const retired = `${transaction}-retired`;
  const prepared = join(transaction, 'prepared.json');
  const committed = join(transaction, 'committed');

  function retire() {
    // Remove the journal in one rename. An interruption during cleanup of the
    // retired files cannot turn a committed transaction into a rollback.
    renameSync(transaction, retired);
    rmSync(retired, { recursive: true });
  }

  function recover() {
    rmSync(retired, { recursive: true, force: true });
    if (!existsSync(transaction)) return;
    if (existsSync(prepared) && !existsSync(committed)) {
      const previous = JSON.parse(readFileSync(prepared, 'utf8')) as PreviousRelease;
      if (!previous || releaseKeys.some((key) => typeof previous[key] !== 'boolean')) {
        throw Error('Invalid firmware publication journal');
      }
      for (const key of [...releaseKeys].reverse()) {
        const live = directories[key];
        const backup = join(transaction, key, 'previous');
        const pending = join(transaction, key, 'pending');
        if (existsSync(backup)) {
          if (existsSync(live)) renameSync(live, pending);
          renameSync(backup, live);
        } else if (!previous[key] && !existsSync(pending) && existsSync(live)) {
          renameSync(live, pending);
        }
      }
    }
    retire();
  }

  async function publish(
    files: ReadonlyMap<string, Buffer>,
    verifyCopies: (directory: string) => void,
    verifyCatalog: () => Promise<void>,
  ) {
    try {
      const previous = { artifacts: existsSync(directories.artifacts), assets: existsSync(directories.assets) };
      for (const key of releaseKeys) {
        mkdirSync(dirname(directories[key]), { recursive: true });
        const pending = join(transaction, key, 'pending');
        mkdirSync(pending, { recursive: true });
        for (const [name, data] of files) writeFileSync(join(pending, name), data);
        verifyCopies(pending);
      }

      const draft = `${prepared}.tmp`;
      writeFileSync(draft, JSON.stringify(previous));
      renameSync(draft, prepared);
      for (const key of releaseKeys) {
        const live = directories[key];
        if (previous[key]) renameSync(live, join(transaction, key, 'previous'));
        renameSync(join(transaction, key, 'pending'), live);
      }
      for (const key of releaseKeys) verifyCopies(directories[key]);
      await verifyCatalog();
      writeFileSync(committed, '');
    } catch (error) {
      try {
        recover();
      } catch (recoveryError) {
        throw new AggregateError([error, recoveryError], 'Firmware publication rollback failed');
      }
      throw error;
    }
    retire();
  }

  return { recover, publish };
}
