import { createHash, randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { Router } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import { BreedingControlsSchema, GenomeSchema, TraitLocksSchema, ProjectSnapshotSchema } from '../../src/domain/schema.js';
import { analyzeReference, configuredProviders, defaultProviderId, isConfiguredModel, refineGenome } from '../ai/providers.js';
import { ProviderError, type ProviderId } from '../ai/contracts.js';
import * as persistence from '../persistence.js';
import { captureWebsite } from '../capture.js';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 4 } });
const AnalysisRequestSchema = z.object({ providerId: z.enum(['gemini', 'openrouter']), model: z.string().trim().min(1).max(160), requestId: z.string().max(100).optional() });
const RefinementRequestSchema = z.object({
  providerId: z.enum(['gemini', 'openrouter']),
  model: z.string().trim().min(1).max(160),
  requestId: z.string().max(100).optional(),
  genome: GenomeSchema,
  locks: TraitLocksSchema,
  instruction: z.string().trim().min(5).max(500),
}).strict();

let activeCaptures = 0;
const cache = new Map<string, { expiresAt: number; result: unknown }>();
const requestCounts = new Map<string, { resetAt: number; count: number }>();

const getRequestId = (req: Request, supplied?: string) => supplied && /^[a-zA-Z\d_-]{1,100}$/.test(supplied) ? supplied : String(req.headers['x-request-id'] ?? randomUUID()).slice(0, 100);
const respond = (res: Response, requestId: string, data: unknown) => res.json({ ok: true, requestId, data });
const respondError = (res: Response, requestId: string, code: string, message: string, retryAfterSeconds?: number) => {
  const retryAfter = retryAfterSeconds === undefined ? {} : { retryAfterSeconds };
  res.status(code === 'NOT_FOUND' ? 404 : code === 'VALIDATION_ERROR' ? 400 : code === 'NOT_CONFIGURED' ? 503 : code === 'UNAUTHORIZED' ? 502 : code === 'RATE_LIMITED' ? 429 : code === 'UNSUPPORTED_IMAGE' ? 400 : code === 'INVALID_OUTPUT' ? 502 : code === 'TIMEOUT' ? 504 : code === 'CANCELLED' ? 499 : code === 'MODEL_UNAVAILABLE' ? 502 : 502)
    .json({ ok: false, requestId, error: { code, message: message.slice(0, 300), ...retryAfter } });
};

function imageFormat(bytes: Buffer): 'png' | 'jpeg' | 'webp' | undefined {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return undefined;
}

function allowRequest(ip: string): number | undefined {
  const max = Math.max(1, Math.min(100, Number(process.env.AI_REQUESTS_PER_IP_PER_HOUR ?? 10) || 10));
  const now = Date.now();
  const current = requestCounts.get(ip);
  if (!current || current.resetAt <= now) {
    requestCounts.set(ip, { count: 1, resetAt: now + 60 * 60 * 1000 });
    return undefined;
  }
  if (current.count >= max) return Math.ceil((current.resetAt - now) / 1000);
  current.count += 1;
  return undefined;
}

function getSignal(req: Request, res: Response) {
  const timeoutMs = Math.max(5_000, Math.min(120_000, Number(process.env.AI_REQUEST_TIMEOUT_MS ?? 60_000) || 60_000));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('provider timeout')), timeoutMs);
  res.on('close', () => { if (!res.writableEnded) controller.abort(new Error('client disconnected')); });
  res.on('finish', () => clearTimeout(timer));
  req.on('aborted', () => controller.abort(new Error('client disconnected')));
  return controller.signal;
}

router.get('/health', (_req, res) => res.json({ ok: true, requestId: randomUUID(), data: { status: 'ok' } }));

router.get('/ai/providers', (_req, res) => {
  res.json({ ok: true, requestId: randomUUID(), data: { providers: configuredProviders(), defaultProvider: defaultProviderId() ?? null } });
});

router.post('/capture', async (req, res) => {
  const requestId = getRequestId(req);
  const parsed = z.object({ url: z.string().trim().url().max(2048) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ ok: false, requestId, error: { code: 'INVALID_URL', message: 'Enter a valid public website URL, including https://.' } });
  const retryAfter = allowRequest(req.ip || req.socket.remoteAddress || 'unknown');
  if (retryAfter) return respondError(res, requestId, 'RATE_LIMITED', 'The hourly capture limit has been reached.', retryAfter);
  if (activeCaptures >= 2) return res.status(503).json({ ok: false, requestId, error: { code: 'CAPTURE_BUSY', message: 'Capture is busy. Try again in a moment.' } });
  activeCaptures++;
  try {
    const image = await captureWebsite(parsed.data.url);
    return respond(res, requestId, { image: image.toString('base64') });
  } catch (error) {
    console.warn(JSON.stringify({ event: 'capture.failed', requestId, reason: error instanceof Error ? error.message : 'unknown' }));
    return res.status(400).json({ ok: false, requestId, error: { code: 'CAPTURE_FAILED', message: 'Could not capture this website. Check that the URL is public and try again, or upload a screenshot.' } });
  } finally { activeCaptures--; }
});

router.post('/analysis', (req, res, next) => upload.single('image')(req, res, (error) => error ? next(error) : next()), async (req, res) => {
  const requestId = getRequestId(req, req.body?.requestId);
  const parsed = AnalysisRequestSchema.safeParse(req.body);
  if (!parsed.success) return respondError(res, requestId, 'INVALID_OUTPUT', 'Choose a configured provider and retry the screenshot analysis.');
  if (!isConfiguredModel(parsed.data.providerId, parsed.data.model)) return respondError(res, requestId, 'MODEL_UNAVAILABLE', 'Choose one of the models configured for this provider and retry.');
  if (!req.file) return respondError(res, requestId, 'UNSUPPORTED_IMAGE', 'Choose a PNG, JPEG, or WebP screenshot under 8 MB.');
  const format = imageFormat(req.file.buffer);
  if (!format) return respondError(res, requestId, 'UNSUPPORTED_IMAGE', 'The selected file is not a supported PNG, JPEG, or WebP image.');
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const retryAfter = allowRequest(ip);
  if (retryAfter) return respondError(res, requestId, 'RATE_LIMITED', 'This session has reached its hourly analysis limit. Try again after the displayed wait.', retryAfter);

  const startedAt = Date.now();
  try {
    const decoded = await sharp(req.file.buffer, { failOn: 'error', limitInputPixels: 40_000_000 }).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 86, effort: 4 }).toBuffer({ resolveWithObject: true });
    if (!decoded.info.width || !decoded.info.height) return respondError(res, requestId, 'UNSUPPORTED_IMAGE', 'The screenshot could not be decoded. Choose another image.');
    const bytes = decoded.data;
    const providerId = parsed.data.providerId as ProviderId;
    const model = parsed.data.model;
    const scope = createHash('sha256').update(ip).digest('hex').slice(0, 16);
    const cacheKey = createHash('sha256').update(`${scope}:${providerId}:${model}:crossbreed-v1:`).update(bytes).digest('hex');
    const now = Date.now();
    for (const [key, entry] of cache) if (entry.expiresAt <= now) cache.delete(key);
    const cached = cache.get(cacheKey);
    if (cached) return respond(res, requestId, cached.result);
    const signal = getSignal(req, res);
    const result = await analyzeReference({ providerId, model, bytes, mimeType: 'image/webp', signal });
    const response = { ...result.analysis, providerId, model: result.model, promptVersion: result.promptVersion, usage: result.usage, imageDimensions: { width: decoded.info.width, height: decoded.info.height } };
    const ttlSeconds = Math.max(0, Math.min(86_400, Number(process.env.AI_ANALYSIS_CACHE_TTL_SECONDS ?? 3600) || 3600));
    if (ttlSeconds > 0) {
      if (cache.size >= 500) cache.delete(cache.keys().next().value as string);
      cache.set(cacheKey, { expiresAt: Date.now() + ttlSeconds * 1000, result: response });
    }
    console.info(JSON.stringify({ event: 'analysis.complete', requestId, providerId, durationMs: Date.now() - startedAt }));
    return respond(res, requestId, response);
  } catch (error) {
    const providerError = error instanceof ProviderError ? error : undefined;
    const code = providerError?.code ?? (error instanceof Error && /Input file|unsupported|decode/i.test(error.message) ? 'UNSUPPORTED_IMAGE' : 'UPSTREAM_FAILURE');
    const message = providerError?.message ?? (code === 'UNSUPPORTED_IMAGE' ? 'The screenshot could not be decoded. Choose another image.' : 'Analysis failed. The uploaded reference is still available for manual review or retry.');
    console.warn(JSON.stringify({ event: 'analysis.failed', requestId, code, durationMs: Date.now() - startedAt }));
    return respondError(res, requestId, code, message, providerError?.retryAfterSeconds);
  }
});

router.post('/refinement', async (req, res) => {
  const requestId = getRequestId(req, req.body?.requestId);
  const parsed = RefinementRequestSchema.safeParse(req.body);
  if (!parsed.success) return respondError(res, requestId, 'INVALID_OUTPUT', 'Check the instruction length and genome values, then retry.');
  if (!isConfiguredModel(parsed.data.providerId, parsed.data.model)) return respondError(res, requestId, 'MODEL_UNAVAILABLE', 'Choose one of the models configured for this provider and retry.');
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const retryAfter = allowRequest(ip);
  if (retryAfter) return respondError(res, requestId, 'RATE_LIMITED', 'This session has reached its hourly AI request limit. Try again after the displayed wait.', retryAfter);
  const startedAt = Date.now();
  try {
    const result = await refineGenome({ ...parsed.data, signal: getSignal(req, res) });
    console.info(JSON.stringify({ event: 'refinement.complete', requestId, providerId: result.providerId, durationMs: Date.now() - startedAt }));
    return respond(res, requestId, result);
  } catch (error) {
    const providerError = error instanceof ProviderError ? error : undefined;
    const code = providerError?.code ?? 'UPSTREAM_FAILURE';
    console.warn(JSON.stringify({ event: 'refinement.failed', requestId, code, durationMs: Date.now() - startedAt }));
    return respondError(res, requestId, code, providerError?.message ?? 'AI refinement failed. The selected child was not changed.', providerError?.retryAfterSeconds);
  }
});

// Project management endpoints
router.get('/projects', async (req, res) => {
  const requestId = getRequestId(req);
  
  try {
    if (!(await persistence.isPersistenceAvailable())) {
      return respondError(res, requestId, 'NOT_CONFIGURED', 'Server-side storage is not available. Projects are stored locally in your browser (IndexedDB).');
    }
    
    const projects = await persistence.listProjects();
    return respond(res, requestId, projects);
  } catch (error) {
    console.warn(JSON.stringify({
      event: 'api.projects.list.error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
      message: 'Falling back to IndexedDB storage'
    }));
    return respondError(res, requestId, 'NOT_CONFIGURED', 'Database unavailable. Using local browser storage instead.');
  }
});

router.get('/projects/:id', async (req, res) => {
  const requestId = getRequestId(req);
  const { id } = req.params;
  
  try {
    if (!(await persistence.isPersistenceAvailable())) {
      return respondError(res, requestId, 'NOT_CONFIGURED', 'Server-side storage is not available.');
    }
    
    const project = await persistence.getProject(id);
    if (!project) {
      return respondError(res, requestId, 'NOT_FOUND', 'Project not found.');
    }
    
    return respond(res, requestId, project);
  } catch (error) {
    console.error(JSON.stringify({
      event: 'api.projects.get.error',
      requestId,
      id,
      error: error instanceof Error ? error.message : String(error)
    }));
    return respondError(res, requestId, 'UPSTREAM_FAILURE', 'Failed to retrieve project. Try again.');
  }
});

router.post('/projects', async (req, res) => {
  const requestId = getRequestId(req);
  
  try {
    if (!(await persistence.isPersistenceAvailable())) {
      return respondError(res, requestId, 'NOT_CONFIGURED', 'Server-side storage is not available. Projects are stored locally in your browser.');
    }
    
    const parsed = ProjectSnapshotSchema.safeParse(req.body);
    if (!parsed.success) {
      return respondError(res, requestId, 'VALIDATION_ERROR', 'Invalid project data.');
    }
    
    await persistence.saveProject(parsed.data);
    return respond(res, requestId, { id: parsed.data.id, success: true });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'api.projects.create.error',
      requestId,
      error: error instanceof Error ? error.message : String(error)
    }));
    return respondError(res, requestId, 'UPSTREAM_FAILURE', 'Failed to save project. Try again.');
  }
});

router.put('/projects/:id', async (req, res) => {
  const requestId = getRequestId(req);
  const { id } = req.params;
  
  try {
    if (!(await persistence.isPersistenceAvailable())) {
      return respondError(res, requestId, 'NOT_CONFIGURED', 'Server-side storage is not available.');
    }
    
    const parsed = ProjectSnapshotSchema.safeParse({ ...req.body, id });
    if (!parsed.success) {
      return respondError(res, requestId, 'VALIDATION_ERROR', 'Invalid project data.');
    }
    
    await persistence.saveProject(parsed.data);
    return respond(res, requestId, { id, success: true });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'api.projects.update.error',
      requestId,
      id,
      error: error instanceof Error ? error.message : String(error)
    }));
    return respondError(res, requestId, 'UPSTREAM_FAILURE', 'Failed to update project. Try again.');
  }
});

router.delete('/projects/:id', async (req, res) => {
  const requestId = getRequestId(req);
  const { id } = req.params;
  
  try {
    if (!(await persistence.isPersistenceAvailable())) {
      return respondError(res, requestId, 'NOT_CONFIGURED', 'Server-side storage is not available.');
    }
    
    await persistence.removeProject(id);
    return respond(res, requestId, { id, success: true });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'api.projects.delete.error',
      requestId,
      id,
      error: error instanceof Error ? error.message : String(error)
    }));
    return respondError(res, requestId, 'UPSTREAM_FAILURE', 'Failed to delete project. Try again.');
  }
});

// Database health check
router.get('/database/health', async (req, res) => {
  const requestId = getRequestId(req);
  
  try {
    const isAvailable = await persistence.isPersistenceAvailable();
    return respond(res, requestId, { 
      available: isAvailable,
      mode: isAvailable ? 'postgresql' : 'indexeddb',
      message: isAvailable ? 'Database connection is active' : 'Using local IndexedDB storage'
    });
  } catch (error) {
    return respond(res, requestId, { 
      available: false,
      mode: 'indexeddb',
      message: 'Database check failed - using local IndexedDB storage'
    });
  }
});

router.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
  const requestId = getRequestId(req);
  if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'LIMIT_FILE_SIZE') {
    return respondError(res, requestId, 'UNSUPPORTED_IMAGE', 'The screenshot exceeds the 8 MB upload limit. Resize it and retry.');
  }
  return respondError(res, requestId, 'UNSUPPORTED_IMAGE', 'The upload could not be read. Choose a PNG, JPEG, or WebP screenshot under 8 MB.');
});

export default router;
