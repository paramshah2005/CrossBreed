import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSampleProject } from '../src/domain/samples.js';

const db = vi.hoisted(() => ({ query: vi.fn(), isDatabaseAvailable: vi.fn() }));
vi.mock('./db.js', () => db);
import { getProject, isPersistenceAvailable, listProjects, removeProject, saveProject } from './persistence.js';

describe('project snapshot storage', () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it('checks both the database connection and the migrated table', async () => {
    db.isDatabaseAvailable.mockResolvedValue(true);
    db.query.mockResolvedValue({ rows: [{ available: false }] });
    expect(await isPersistenceAvailable()).toBe(false);
    db.query.mockResolvedValue({ rows: [{ available: true }] });
    expect(await isPersistenceAvailable()).toBe(true);
    db.isDatabaseAvailable.mockResolvedValue(false);
    expect(await isPersistenceAvailable()).toBe(false);
  });

  it('round-trips validated snapshots with string IDs and reference data', async () => {
    const project = createSampleProject();
    db.query.mockResolvedValue({ rows: [{ snapshot: project }] });
    await saveProject(project);
    expect(db.query.mock.calls[0][1][0]).toBe(project.id);
    expect(JSON.parse(db.query.mock.calls[0][1][1])).toEqual(project);
    expect(await getProject(project.id)).toEqual(project);
    expect(await listProjects()).toEqual([project]);
    await removeProject(project.id);
    expect(db.query.mock.calls.at(-1)?.[1]).toEqual([project.id]);
  });

  it('rejects malformed stored snapshots', async () => {
    db.query.mockResolvedValue({ rows: [{ snapshot: { id: 'broken' } }] });
    await expect(listProjects()).rejects.toThrow();
  });
});
