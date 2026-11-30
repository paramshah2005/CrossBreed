import 'dotenv/config';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import api from './routes/api.js';
import { initDatabase } from './db.js';

const app = express();
const serverDir = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(serverDir, '../client');

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use('/api/projects', express.json({ limit: '26mb' }));
app.use(express.json({ limit: '48kb' }));
app.use('/api', api);
app.use(express.static(clientDir, { index: false, maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(clientDir, 'index.html')));
app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const requestId = randomUUID();
  console.error(JSON.stringify({ event: 'server.request-failed', requestId, category: error instanceof Error ? error.name : 'unknown' }));
  res.status(500).json({ ok: false, requestId, error: { code: 'UPSTREAM_FAILURE', message: 'The request could not be completed. Try again.' } });
});

// Initialize database connection asynchronously (non-blocking)
setTimeout(() => {
  try {
    const pool = initDatabase();
    if (pool) {
      console.info(JSON.stringify({ 
        event: 'database.init.async', 
        status: 'started', 
        message: 'Database connection attempt started in background' 
      }));
    }
  } catch (error) {
    // Don't crash the server on database connection failure
    console.warn(JSON.stringify({ 
      event: 'database.init.async.error', 
      status: 'warning', 
      message: 'Background database initialization failed',
      error: error instanceof Error ? error.message : String(error)
    }));
  }
}, 1000); // Delay by 1 second to let server start first

const port = Math.max(1, Math.min(65535, Number(process.env.PORT ?? 8787) || 8787));
const host = process.env.HOST?.trim() || '0.0.0.0';
const server = createServer(app);
server.listen(port, host, () => console.info(`Crossbreed listening on ${host}:${port}`));
