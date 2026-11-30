import type { ProjectSnapshot } from '../domain/schema.js';
import * as indexedDb from './db.js';

/**
 * Unified persistence layer that tries PostgreSQL first, falls back to IndexedDB
 */

let databaseMode: 'postgresql' | 'indexeddb' | 'unknown' = 'unknown';

/**
 * Check if PostgreSQL database is available
 */
async function checkDatabaseAvailability(): Promise<boolean> {
  try {
    const response = await fetch('/api/database/health');
    if (!response.ok) { databaseMode = 'indexeddb'; return false; }
    
    const data = await response.json();
    if (data.ok && data.data.available) {
      databaseMode = 'postgresql';
      return true;
    }
  } catch (error) {
    // Network error or server unavailable
    console.debug('Database check failed:', error);
  }
  
  databaseMode = 'indexeddb';
  return false;
}

/**
 * Get current storage mode
 */
export function getStorageMode(): string {
  return databaseMode;
}

/**
 * List all projects
 */
export async function listProjects(): Promise<ProjectSnapshot[]> {
  const isPgAvailable = await checkDatabaseAvailability();
  
  if (isPgAvailable) {
    try {
      const response = await fetch('/api/projects');
      if (!response.ok) {
        throw new Error(`API error: ${response.status}`);
      }
      
      const data = await response.json();
      if (data.ok) {
        const localProjects = await indexedDb.listProjects();
        const merged = new Map<string, ProjectSnapshot>();
        for (const project of [...data.data as ProjectSnapshot[], ...localProjects]) {
          const existing = merged.get(project.id);
          if (!existing || project.updatedAt > existing.updatedAt) merged.set(project.id, project);
        }
        return [...merged.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      } else {
        throw new Error(data.error?.message || 'Unknown error');
      }
    } catch (error) {
      console.warn('PostgreSQL storage failed, falling back to IndexedDB:', error);
      databaseMode = 'indexeddb';
      return indexedDb.listProjects();
    }
  }
  
  // Use IndexedDB
  return indexedDb.listProjects();
}

/**
 * Get a specific project by ID
 */
export async function getProject(id: string): Promise<ProjectSnapshot | undefined> {
  const isPgAvailable = await checkDatabaseAvailability();
  
  if (isPgAvailable) {
    try {
      const response = await fetch(`/api/projects/${id}`);
      if (response.status === 404) {
        return indexedDb.getProject(id);
      }
      
      if (!response.ok) {
        throw new Error(`API error: ${response.status}`);
      }
      
      const data = await response.json();
      if (data.ok) {
        return data.data;
      } else if (data.error?.code === 'NOT_FOUND') {
        return undefined;
      } else {
        throw new Error(data.error?.message || 'Unknown error');
      }
    } catch (error) {
      console.warn('PostgreSQL storage failed, falling back to IndexedDB:', error);
      databaseMode = 'indexeddb';
      return indexedDb.getProject(id);
    }
  }
  
  // Use IndexedDB
  return indexedDb.getProject(id);
}

/**
 * Save a project (create or update)
 */
export async function saveProject(project: ProjectSnapshot): Promise<void> {
  const isPgAvailable = await checkDatabaseAvailability();
  
  if (isPgAvailable) {
    try {
      const response = await fetch('/api/projects', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(project),
      });
      
      if (!response.ok) {
        throw new Error(`API error: ${response.status}`);
      }
      
      const data = await response.json();
      if (!data.ok) {
        throw new Error(data.error?.message || 'Unknown error');
      }
      
      // Also save locally as backup
      await indexedDb.saveProject(project);
      return;
    } catch (error) {
      console.warn('PostgreSQL storage failed, falling back to IndexedDB:', error);
      databaseMode = 'indexeddb';
    }
  }
  
  // Use IndexedDB
  await indexedDb.saveProject(project);
}

/**
 * Remove a project
 */
export async function removeProject(id: string): Promise<void> {
  const isPgAvailable = await checkDatabaseAvailability();
  
  if (isPgAvailable) {
    try {
      const response = await fetch(`/api/projects/${id}`, {
        method: 'DELETE',
      });
      
      if (!response.ok && response.status !== 404) {
        throw new Error(`API error: ${response.status}`);
      }
      
      // Also remove locally
      await indexedDb.removeProject(id);
      return;
    } catch (error) {
      console.warn('PostgreSQL storage failed, falling back to IndexedDB:', error);
      databaseMode = 'indexeddb';
    }
  }
  
  // Use IndexedDB
  await indexedDb.removeProject(id);
}

/**
 * Migrate all IndexedDB projects to PostgreSQL
 */
export async function migrateToPostgreSQL(): Promise<{ success: number; failed: number }> {
  const localProjects = await indexedDb.listProjects();
  let success = 0;
  let failed = 0;
  
  for (const project of localProjects) {
    try {
      await saveProject(project);
      success++;
    } catch (error) {
      console.error(`Failed to migrate project ${project.id}:`, error);
      failed++;
    }
  }
  
  return { success, failed };
}