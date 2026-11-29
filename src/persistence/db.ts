import { openDB } from 'idb';
import { ProjectSnapshotSchema, type ProjectSnapshot } from '../domain/schema.js';

const database = openDB('crossbreed-workspace', 1, {
  upgrade(db) {
    if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
  },
});

export async function listProjects(): Promise<ProjectSnapshot[]> {
  const records = await (await database).getAll('projects');
  return records.map((record) => ProjectSnapshotSchema.parse(record)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getProject(id: string): Promise<ProjectSnapshot | undefined> {
  const record = await (await database).get('projects', id);
  return record ? ProjectSnapshotSchema.parse(record) : undefined;
}

export async function saveProject(project: ProjectSnapshot): Promise<void> {
  const validated = ProjectSnapshotSchema.parse(project);
  await (await database).put('projects', validated);
}

export async function removeProject(id: string): Promise<void> {
  await (await database).delete('projects', id);
}
