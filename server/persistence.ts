import { ProjectSnapshotSchema, type ProjectSnapshot } from '../src/domain/schema.js';
import { query, isDatabaseAvailable } from './db.js';

// Store the validated project as a single JSON document. The browser uses the
// same schema, including its string IDs and embedded reference images.
export async function listProjects(): Promise<ProjectSnapshot[]> {
  const result = await query<{ snapshot: unknown }>(
    'SELECT snapshot FROM project_snapshots ORDER BY updated_at DESC'
  );
  return result.rows.map((row) => ProjectSnapshotSchema.parse(row.snapshot));
}

export async function getProject(id: string): Promise<ProjectSnapshot | undefined> {
  const result = await query<{ snapshot: unknown }>(
    'SELECT snapshot FROM project_snapshots WHERE id = $1', [id]
  );
  return result.rows[0] ? ProjectSnapshotSchema.parse(result.rows[0].snapshot) : undefined;
}

export async function saveProject(project: ProjectSnapshot): Promise<void> {
  const snapshot = ProjectSnapshotSchema.parse(project);
  await query(
    `INSERT INTO project_snapshots (id, snapshot, updated_at)
     VALUES ($1, $2::jsonb, $3::timestamptz)
     ON CONFLICT (id) DO UPDATE SET snapshot = EXCLUDED.snapshot, updated_at = EXCLUDED.updated_at
     WHERE project_snapshots.updated_at <= EXCLUDED.updated_at`,
    [snapshot.id, JSON.stringify(snapshot), snapshot.updatedAt]
  );
}

export async function removeProject(id: string): Promise<void> {
  await query('DELETE FROM project_snapshots WHERE id = $1', [id]);
}

export async function isPersistenceAvailable(): Promise<boolean> {
  if (!await isDatabaseAvailable()) return false;
  try {
    const result = await query<{ available: boolean }>("SELECT to_regclass('public.project_snapshots') IS NOT NULL AS available");
    return result.rows[0]?.available === true;
  } catch {
    return false;
  }
}
