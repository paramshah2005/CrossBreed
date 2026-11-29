import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { query, initDatabase } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Run database migrations
 */
async function runMigrations() {
  console.info(JSON.stringify({ event: 'migration.start', message: 'Starting database migrations' }));

  try {
    // Read the migration file
    const migrationPath = path.join(__dirname, 'migrations', '001_initial_schema.sql');
    const migrationSql = readFileSync(migrationPath, 'utf-8');
    
    // Run the migration
    await query(migrationSql);
    
    console.info(JSON.stringify({ 
      event: 'migration.success', 
      message: 'Database schema created successfully' 
    }));
  } catch (error) {
    console.error(JSON.stringify({ 
      event: 'migration.error', 
      error: error instanceof Error ? error.message : String(error),
      message: 'Failed to run database migrations' 
    }));
    process.exit(1);
  }
}

// If this script is run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  const pool = initDatabase();
  if (!pool) {
    console.error(JSON.stringify({ 
      event: 'migration.error', 
      message: 'Database not configured. Set DATABASE_URL environment variable.' 
    }));
    process.exit(1);
  }
  
  await runMigrations();
  process.exit(0);
}