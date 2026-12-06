import { openDatabaseAsync } from 'expo-sqlite';

import { openProjectRepository } from './project-repository';

let opening: ReturnType<typeof openProjectRepository> | undefined;

export function getStudioRepository() {
  opening ??= openDatabaseAsync('boardpilot-studio.db').then(async (database) => {
    try {
      return await openProjectRepository(database);
    } catch (error) {
      await database.closeAsync();
      throw error;
    }
  }).catch((error: unknown) => {
    opening = undefined;
    throw error;
  });
  return opening;
}
