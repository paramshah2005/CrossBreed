import { Pool } from 'pg';
import { randomUUID } from 'node:crypto';

// Database connection pool
let pool: Pool | null = null;

/**
 * Initialize the database connection pool
 */
export function initDatabase(): Pool | null {
  const databaseUrl = process.env.DATABASE_URL;
  
  if (!databaseUrl) {
    console.warn(JSON.stringify({ 
      event: 'database.init', 
      status: 'warning', 
      message: 'DATABASE_URL not configured. Server will operate in IndexedDB-only mode.' 
    }));
    return null;
  }

  try {
    pool = new Pool({
      connectionString: databaseUrl,
      ssl: {
        rejectUnauthorized: true, // With verify-full, we should validate the certificate
      },
      max: 10,
      min: 1,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
    });

    // Test the connection with a timeout
    const connectionTest = Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Connection timeout')), 5000)
      )
    ]);

    connectionTest
      .then(() => {
        console.info(JSON.stringify({ 
          event: 'database.init', 
          status: 'success', 
          message: 'Connected to Neon PostgreSQL database' 
        }));
      })
      .catch((error) => {
        console.warn(JSON.stringify({ 
          event: 'database.init', 
          status: 'warning', 
          message: 'Database connection unavailable - running in IndexedDB mode',
          error: error instanceof Error ? error.message : String(error)
        }));
        // Don't set pool to null immediately, let lazy connections fail gracefully
      });

    return pool;
  } catch (error) {
    console.warn(JSON.stringify({ 
      event: 'database.init', 
      status: 'warning', 
      message: 'Database initialization warning - running in IndexedDB mode',
      error: error instanceof Error ? error.message : String(error)
    }));
    return pool; // Return pool anyway for lazy connection attempts
  }
}

/**
 * Get the database pool instance
 */
export function getPool(): Pool | null {
  return pool;
}

/**
 * Execute a query with error handling
 */
export async function query<T = any>(text: string, params?: any[]): Promise<{ rows: T[]; rowCount: number }> {
  const dbPool = getPool();
  
  if (!dbPool) {
    throw new Error('Database not configured');
  }

  const start = Date.now();
  const requestId = randomUUID();
  
  try {
    const result = await dbPool.query(text, params);
    const duration = Date.now() - start;
    
    console.debug(JSON.stringify({
      event: 'database.query',
      requestId,
      durationMs: duration,
      query: text.substring(0, 100) + (text.length > 100 ? '...' : ''),
      rowCount: result.rowCount
    }));
    
    return { rows: result.rows as T[], rowCount: result.rowCount ?? 0 };
  } catch (error) {
    console.warn(JSON.stringify({
      event: 'database.query.error',
      requestId,
      query: text.substring(0, 100) + (text.length > 100 ? '...' : ''),
      error: error instanceof Error ? error.message : String(error),
      message: 'Database query failed - falling back to IndexedDB'
    }));
    
    throw error;
  }
}

/**
 * Check if database is available
 */
export async function isDatabaseAvailable(): Promise<boolean> {
  if (!pool) {
    return false;
  }
  
  try {
    // Try a quick connection test
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Connection test timeout')), 2000)
      )
    ]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Close the database connection pool
 */
export async function closeDatabase(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    console.info(JSON.stringify({ 
      event: 'database.close', 
      status: 'success', 
      message: 'Database connection pool closed' 
    }));
  }
}