import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';

import { projectTemplate } from '../src/features/studio/project';
import { openProjectRepository } from '../src/features/studio/project-repository';

function adapter(db) {
  return {
    execAsync: async (sql) => db.exec(sql),
    getFirstAsync: async (sql, ...params) => db.query(sql).get(...params),
    getAllAsync: async (sql, ...params) => db.query(sql).all(...params),
    runAsync: async (sql, ...params) => db.run(sql, ...params),
    withTransactionAsync: async (run) => {
      db.exec('BEGIN');
      try {
        await run();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

test('SQLite stores both project types, saves edits in order and cascades file deletion', async () => {
  using sqlite = new Database(':memory:');
  const db = await openProjectRepository(adapter(sqlite));
  const [python, firmware] = await Promise.all([
    db.create(projectTemplate("Reader's test", 'micropython', 'waveshare.rp2350-usb-c')),
    db.create(projectTemplate('C runtime', 'firmware', 'espressif.esp32-s3-usb-otg')),
  ]);
  const { files: [entry] } = await db.get(python);
  await Promise.all([db.save(python, entry.id, 'early'), db.save(python, entry.id, 'latest')]);
  await db.renameFile(python, entry, 'src/start.py');
  await db.addFile(python, 'src/read.py');
  await expect(db.addFile(python, 'src/READ.py')).rejects.toThrow('already uses');
  await expect(db.removeFile(python, entry.id)).rejects.toThrow('required');
  const reopened = await openProjectRepository(adapter(sqlite));
  expect(await reopened.get(python)).toMatchObject({
    name: "Reader's test",
    entry: 'src/start.py',
    files: [{ path: 'src/read.py', source: '' }, { path: 'src/start.py', source: 'latest' }],
  });
  expect(await reopened.get(firmware)).toMatchObject({ framework: 'esp-idf', kind: 'firmware' });
  await reopened.remove(python);
  expect(await reopened.get(python)).toBeNull();
  expect(sqlite.query('SELECT COUNT(*) AS count FROM project_files WHERE project_id = ?').get(python).count).toBe(0);
});
