import type { AnalysisOutput, Genome, TraitLocks } from '../domain/schema.js';

export interface ProviderOption {
  id: 'gemini' | 'openrouter';
  models: string[];
  defaultModel: string;
  capabilities: { imageAnalysis: boolean; textRefinement: boolean };
}

export class ApiError extends Error {
  constructor(message: string, public readonly code: string, public readonly retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiError';
  }
}

type ApiEnvelope<T> = { ok: true; requestId: string; data: T } | { ok: false; requestId: string; error: { code: string; message: string; retryAfterSeconds?: number } };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try { response = await fetch(url, init); }
  catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('Crossbreed could not reach its server. Check the connection or keep using sample mode.', 'UPSTREAM_FAILURE');
  }
  const envelope = await response.json().catch(() => null) as ApiEnvelope<T> | null;
  if (!envelope || typeof envelope !== 'object' || !('ok' in envelope)) throw new ApiError('The server returned an unreadable response. Retry the action.', 'UPSTREAM_FAILURE');
  if (!envelope.ok) throw new ApiError(envelope.error.message, envelope.error.code, envelope.error.retryAfterSeconds);
  return envelope.data;
}

export async function getProviderOptions() {
  return request<{ providers: ProviderOption[]; defaultProvider: ProviderOption['id'] | null }>('/api/ai/providers');
}

export async function analyzeScreenshot(input: { providerId: ProviderOption['id']; model: string; image: Blob; fileName: string; signal: AbortSignal }) {
  const body = new FormData();
  body.append('providerId', input.providerId);
  body.append('model', input.model);
  body.append('requestId', crypto.randomUUID());
  body.append('image', input.image, input.fileName);
  return request<AnalysisOutput & { providerId: string; model: string; promptVersion: string; approximations: string[]; usage?: { inputTokens?: number; outputTokens?: number } }>('/api/analysis', {
    method: 'POST', body, signal: input.signal,
  });
}

export async function refineScreenshot(input: { providerId: ProviderOption['id']; model: string; genome: Genome; locks: TraitLocks; instruction: string; signal: AbortSignal }) {
  return request<{ genome: Genome; changeSummary: string; providerId: string; model: string }>('/api/refinement', {
    method: 'POST', signal: input.signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ providerId: input.providerId, model: input.model, genome: input.genome, locks: input.locks, instruction: input.instruction, requestId: crypto.randomUUID() }),
  });
}

export async function captureReference(url: string) {
  const result = await request<{ image: string }>('/api/capture', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
  });
  const bytes = Uint8Array.from(atob(result.image), (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: 'image/png' });
}
