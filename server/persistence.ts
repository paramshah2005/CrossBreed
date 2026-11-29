import { ProjectSnapshotSchema, type ProjectSnapshot } from '../src/domain/schema.js';
import { query, isDatabaseAvailable } from './db.js';

/**
 * Server-side persistence layer for PostgreSQL
 */

export async function listProjects(): Promise<ProjectSnapshot[]> {
  if (!isDatabaseAvailable()) {
    throw new Error('Database not available - using IndexedDB storage');
  }

  try {
    const result = await query<ProjectSnapshot>(
      `SELECT id, name, description, brief, genome, parents, children, generations, 
              revisions, analysis_records, image_references, breeding_controls, 
              trait_locks, tags, is_sample, created_at, updated_at
       FROM projects 
       WHERE deleted_at IS NULL 
       ORDER BY updated_at DESC`
    );
    
    return result.rows.map(row => ProjectSnapshotSchema.parse({
      ...row,
      // Ensure arrays are properly formatted
      parents: row.parents || [],
      children: row.children || [],
      generations: row.generations || [],
      revisions: row.revisions || [],
      analysisRecords: row.analysis_records || [],
      imageReferences: row.image_references || [],
      tags: row.tags || [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      breedingControls: row.breeding_controls,
      traitLocks: row.trait_locks,
    }));
  } catch (error) {
    console.error(JSON.stringify({
      event: 'persistence.list.error',
      error: error instanceof Error ? error.message : String(error)
    }));
    throw error;
  }
}

export async function getProject(id: string): Promise<ProjectSnapshot | undefined> {
  if (!isDatabaseAvailable()) {
    throw new Error('Database not available - using IndexedDB storage');
  }

  try {
    const result = await query<ProjectSnapshot>(
      `SELECT id, name, description, brief, genome, parents, children, generations, 
              revisions, analysis_records, image_references, breeding_controls, 
              trait_locks, tags, is_sample, created_at, updated_at
       FROM projects 
       WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    
    if (result.rows.length === 0) {
      return undefined;
    }
    
    const row = result.rows[0];
    return ProjectSnapshotSchema.parse({
      ...row,
      parents: row.parents || [],
      children: row.children || [],
      generations: row.generations || [],
      revisions: row.revisions || [],
      analysisRecords: row.analysis_records || [],
      imageReferences: row.image_references || [],
      tags: row.tags || [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      breedingControls: row.breeding_controls,
      traitLocks: row.trait_locks,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'persistence.get.error',
      id,
      error: error instanceof Error ? error.message : String(error)
    }));
    throw error;
  }
}

export async function saveProject(project: ProjectSnapshot): Promise<void> {
  if (!isDatabaseAvailable()) {
    throw new Error('Database not available - using IndexedDB storage');
  }

  const validated = ProjectSnapshotSchema.parse(project);
  
  try {
    await query(
      `INSERT INTO projects 
       (id, name, description, brief, genome, parents, children, generations, 
        revisions, analysis_records, image_references, breeding_controls, 
        trait_locks, tags, is_sample, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
       ON CONFLICT (id) DO UPDATE SET
         name = $2,
         description = $3,
         brief = $4,
         genome = $5,
         parents = $6,
         children = $7,
         generations = $8,
         revisions = $9,
         analysis_records = $10,
         image_references = $11,
         breeding_controls = $12,
         trait_locks = $13,
         tags = $14,
         is_sample = $15,
         updated_at = $17
       WHERE projects.id = $1`,
      [
        validated.id,
        validated.name,
        validated.description || null,
        validated.brief || null,
        validated.genome,
        validated.parents || [],
        validated.children || [],
        validated.generations || [],
        validated.revisions || [],
        validated.analysisRecords || [],
        validated.imageReferences || [],
        validated.breedingControls || null,
        validated.traitLocks || null,
        validated.tags || [],
        validated.isSample || false,
        validated.createdAt || new Date().toISOString(),
        validated.updatedAt || new Date().toISOString(),
      ]
    );
    
    console.debug(JSON.stringify({
      event: 'persistence.save.success',
      id: validated.id,
      name: validated.name
    }));
  } catch (error) {
    console.error(JSON.stringify({
      event: 'persistence.save.error',
      id: validated.id,
      error: error instanceof Error ? error.message : String(error)
    }));
    throw error;
  }
}

export async function removeProject(id: string): Promise<void> {
  if (!isDatabaseAvailable()) {
    throw new Error('Database not available - using IndexedDB storage');
  }

  try {
    await query(
      'UPDATE projects SET deleted_at = NOW() WHERE id = $1',
      [id]
    );
    
    console.debug(JSON.stringify({
      event: 'persistence.remove.success',
      id
    }));
  } catch (error) {
    console.error(JSON.stringify({
      event: 'persistence.remove.error',
      id,
      error: error instanceof Error ? error.message : String(error)
    }));
    throw error;
  }
}

/**
 * Check if database persistence is available
 */
export async function isPersistenceAvailable(): Promise<boolean> {
  return await isDatabaseAvailable();
}