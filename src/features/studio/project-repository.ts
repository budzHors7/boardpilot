import type { SQLiteDatabase } from 'expo-sqlite';

import { decodeProject, encodeProject, MAX_FILES, MAX_PROJECT_SOURCE_LENGTH, MAX_SOURCE_LENGTH, projectName, validateFilePath, type StudioFile, type StudioProject } from './project';

type ProjectRow = Omit<StudioProject, 'files'> & { id: string; updatedAt: number };
export type StoredFile = StudioFile & { id: string };
export type StoredProject = ProjectRow & { files: StoredFile[] };
type Database = Pick<SQLiteDatabase, 'execAsync' | 'runAsync' | 'getFirstAsync' | 'getAllAsync' | 'withTransactionAsync'>;
const projectColumns = 'id, name, kind, target, framework, entry, updated_at AS updatedAt';

export async function openProjectRepository(db: Database) {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version;
  if (version === 0) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(
        'CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL,' +
        ' framework TEXT NOT NULL, entry TEXT NOT NULL, updated_at INTEGER NOT NULL);' +
        ' CREATE TABLE project_files (id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),' +
        ' project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, path TEXT NOT NULL COLLATE NOCASE,' +
        ' source TEXT NOT NULL, source_length INTEGER NOT NULL, UNIQUE(project_id, path));' +
        ' PRAGMA user_version = 1;',
      );
    });
  } else if (version !== 1) {
    throw new Error('This Studio database needs a newer BoardPilot version.');
  }
  return new ProjectRepository(db);
}

class ProjectRepository {
  private pending: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: Database) {}

  private queue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.pending.then(task);
    this.pending = result.catch(() => undefined);
    return result;
  }

  list = () => this.queue(() =>
    this.db.getAllAsync<ProjectRow>('SELECT ' + projectColumns + ' FROM projects ORDER BY updated_at DESC, id'));

  get = (id: string) => this.queue(async (): Promise<StoredProject | null> => {
    const row = await this.db.getFirstAsync<ProjectRow>('SELECT ' + projectColumns + ' FROM projects WHERE id = ?', id);
    if (!row) return null;
    const files = await this.db.getAllAsync<StoredFile>('SELECT id, path, source FROM project_files WHERE project_id = ? ORDER BY path', id);
    return { ...row, files };
  });

  create = (input: StudioProject) => this.queue(async () => {
    const { name, kind, target, framework, entry, files } = decodeProject(encodeProject(input));
    const row = await this.db.getFirstAsync<{ id: string }>('SELECT lower(hex(randomblob(16))) AS id');
    if (!row) throw new Error('Could not create a project ID.');
    await this.db.withTransactionAsync(async () => {
      await this.db.runAsync('INSERT INTO projects VALUES (?, ?, ?, ?, ?, ?, ?)',
        row.id, name, kind, target, framework, entry, Date.now());
      for (const { path, source } of files) {
        await this.db.runAsync('INSERT INTO project_files (project_id, path, source, source_length) VALUES (?, ?, ?, ?)',
          row.id, path, source, source.length);
      }
    });
    return row.id;
  });

  rename = (id: string, name: string) => this.queue(async () => {
    await this.db.runAsync('UPDATE projects SET name = ?, updated_at = ? WHERE id = ?', projectName(name), Date.now(), id);
  });

  remove = (id: string) => this.queue(async () => {
    await this.db.runAsync('DELETE FROM projects WHERE id = ?', id);
  });

  addFile = (id: string, path: string) => this.queue(async () => {
    validateFilePath(path);
    await this.db.withTransactionAsync(async () => {
      const count = await this.db.getFirstAsync<{ total: number }>('SELECT COUNT(*) AS total FROM project_files WHERE project_id = ?', id);
      if ((count?.total ?? 0) >= MAX_FILES) throw new Error('A project can contain up to 64 files.');
      await this.assertPathAvailable(id, path);
      await this.db.runAsync("INSERT INTO project_files (project_id, path, source, source_length) VALUES (?, ?, '', 0)", id, path);
      await this.touch(id);
    });
  });

  renameFile = (id: string, file: StoredFile, path: string) => this.queue(async () => {
    validateFilePath(path);
    await this.db.withTransactionAsync(async () => {
      await this.assertPathAvailable(id, path, file.id);
      await this.db.runAsync('UPDATE project_files SET path = ? WHERE id = ? AND project_id = ?', path, file.id, id);
      await this.db.runAsync('UPDATE projects SET entry = CASE WHEN entry = ? THEN ? ELSE entry END, updated_at = ? WHERE id = ?',
        file.path, path, Date.now(), id);
    });
  });

  removeFile = (id: string, fileId: string) => this.queue(async () => {
    await this.db.withTransactionAsync(async () => {
      const result = await this.db.runAsync(
        'DELETE FROM project_files WHERE id = ? AND project_id = ? AND path <> (SELECT entry FROM projects WHERE id = ?)', fileId, id, id);
      if (result.changes === 0) throw new Error('The entry file is required.');
      await this.touch(id);
    });
  });

  save = (id: string, fileId: string, source: string) => this.queue(async () => {
    if (source.length > MAX_SOURCE_LENGTH) throw new Error('This file exceeds the source size limit.');
    await this.db.withTransactionAsync(async () => {
      const size = await this.db.getFirstAsync<{ total: number }>(
        'SELECT COALESCE(SUM(source_length), 0) AS total FROM project_files WHERE project_id = ? AND id <> ?', id, fileId);
      if ((size?.total ?? 0) + source.length > MAX_PROJECT_SOURCE_LENGTH) throw new Error('This project exceeds the source size limit.');
      const result = await this.db.runAsync('UPDATE project_files SET source = ?, source_length = ? WHERE id = ? AND project_id = ?',
        source, source.length, fileId, id);
      if (result.changes) await this.touch(id);
    });
  });

  private async assertPathAvailable(id: string, path: string, fileId = '') {
    const existing = await this.db.getFirstAsync('SELECT id FROM project_files WHERE project_id = ? AND path = ? AND id <> ?', id, path, fileId);
    if (existing) throw new Error('A file already uses that path.');
  }

  private touch(id: string) {
    return this.db.runAsync('UPDATE projects SET updated_at = ? WHERE id = ?', Date.now(), id);
  }
}
