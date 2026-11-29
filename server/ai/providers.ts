import { AnalysisOutputSchema, GenomeSchema, TraitGroupSchema, type Genome, type TraitLocks } from '../../src/domain/schema.js';
import { ZodError } from 'zod';
import type { ProviderId, ProviderResult, ProviderSettings, RefinementInput, RefinementResult } from './contracts.js';
import { ProviderError } from './contracts.js';
import { ANALYSIS_INSTRUCTIONS, ANALYSIS_JSON_SCHEMA, PROMPT_VERSION, REFINEMENT_INSTRUCTIONS, REFINEMENT_JSON_SCHEMA } from './prompts.js';

interface RemoteResponse {
  text: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}

const providerEnvironment = (id: ProviderId) => id === 'gemini'
  ? { apiKey: process.env.GEMINI_API_KEY?.trim(), modelsValue: process.env.GEMINI_MODELS, legacyModel: process.env.GEMINI_MODEL, defaultModel: process.env.GEMINI_DEFAULT_MODEL?.trim() }
  : { apiKey: process.env.OPENROUTER_API_KEY?.trim(), modelsValue: process.env.OPENROUTER_MODELS, legacyModel: process.env.OPENROUTER_MODEL, defaultModel: process.env.OPENROUTER_DEFAULT_MODEL?.trim() };

function modelsFromEnv(id: ProviderId): string[] {
  const { modelsValue, legacyModel } = providerEnvironment(id);
  const value = modelsValue?.trim() ? modelsValue : legacyModel;
  if (!value) return [];
  return [...new Set(value.split(',').map((model) => model.trim()).filter((model) => model.length > 0 && model.length <= 160))].slice(0, 50);
}

const providerSettingsFromEnv = (id: ProviderId, requestedModel?: string): ProviderSettings | undefined => {
  const { apiKey } = providerEnvironment(id);
  const models = modelsFromEnv(id);
  const model = requestedModel ?? models[0];
  return apiKey && model && models.includes(model) ? { id, model, apiKey } : undefined;
};

export function configuredProviders() {
  return (['gemini', 'openrouter'] as const).flatMap((id) => {
    const { apiKey, defaultModel } = providerEnvironment(id);
    const models = modelsFromEnv(id);
    if (!apiKey || models.length === 0) return [];
    return [{ id, models, defaultModel: defaultModel && models.includes(defaultModel) ? defaultModel : models[0], capabilities: { imageAnalysis: true, textRefinement: true } }];
  });
}

export function defaultProviderId(): ProviderId | undefined {
  const selected = process.env.AI_DEFAULT_PROVIDER?.trim();
  if ((selected === 'gemini' || selected === 'openrouter') && configuredProviders().some((provider) => provider.id === selected)) return selected;
  return configuredProviders()[0]?.id as ProviderId | undefined;
}

export function isConfiguredModel(id: ProviderId, model: string): boolean {
  return Boolean(providerSettingsFromEnv(id, model));
}

function outputText(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const root = data as Record<string, unknown>;
  if (typeof root.output_text === 'string') return root.output_text;
  if (typeof root.outputText === 'string') return root.outputText;
  const output = root.output;
  if (Array.isArray(output)) {
    const bits: string[] = [];
    for (const item of output) {
      if (!item || typeof item !== 'object') continue;
      const content = (item as Record<string, unknown>).content;
      if (!Array.isArray(content)) continue;
      for (const part of content) {
        if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') bits.push((part as Record<string, string>).text);
      }
    }
    return bits.join('\n');
  }
  const choices = root.choices;
  if (Array.isArray(choices)) {
    const message = choices[0] && typeof choices[0] === 'object' ? (choices[0] as Record<string, unknown>).message : undefined;
    if (message && typeof message === 'object') {
      const content = (message as Record<string, unknown>).content;
      if (typeof content === 'string') return content;
      if (Array.isArray(content)) return content.map((part) => part && typeof part === 'object' ? (part as Record<string, string>).text ?? '' : '').join('\n');
    }
  }
  return '';
}

function tokenUsage(data: unknown): RemoteResponse['usage'] {
  if (!data || typeof data !== 'object') return undefined;
  const usage = (data as Record<string, unknown>).usage;
  if (!usage || typeof usage !== 'object') return undefined;
  const value = usage as Record<string, unknown>;
  const inputTokens = Number(value.input_tokens ?? value.prompt_tokens ?? value.promptTokenCount);
  const outputTokens = Number(value.output_tokens ?? value.completion_tokens ?? value.candidatesTokenCount);
  return { ...(Number.isFinite(inputTokens) && inputTokens > 0 ? { inputTokens } : {}), ...(Number.isFinite(outputTokens) && outputTokens > 0 ? { outputTokens } : {}) };
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > 128_000) {
      await reader.cancel();
      throw new ProviderError('INVALID_OUTPUT', 'The provider response exceeded Crossbreed’s output limit. Retry the request.');
    }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; } catch { return null; }
}

const readResponse = async (response: Response, id: ProviderId): Promise<RemoteResponse> => {
  const data = await readBoundedJson(response);
  if (!response.ok) {
    const retryHeader = response.headers.get('retry-after');
    const retryAfter = retryHeader ? Math.max(0, Number(retryHeader) || Math.ceil((Date.parse(retryHeader) - Date.now()) / 1000)) : undefined;
    if (response.status === 401 || response.status === 403) throw new ProviderError('UNAUTHORIZED', `${id === 'gemini' ? 'Gemini' : 'OpenRouter'} rejected the configured API key.`);
    if (response.status === 429) throw new ProviderError('RATE_LIMITED', 'The provider rate limit was reached. Keep this reference and retry after the provider allows more requests.', retryAfter);
    if (response.status === 413) throw new ProviderError('UNSUPPORTED_IMAGE', 'The selected provider rejected this image size. Upload a smaller reference.');
    if (response.status === 404 || response.status === 400) throw new ProviderError('MODEL_UNAVAILABLE', 'The configured model or structured response format is unavailable. Check the server model setting and its image and JSON-schema support.');
    throw new ProviderError('UPSTREAM_FAILURE', 'The selected provider could not complete the request. Retry or choose another configured provider.');
  }
  if (data && typeof data === 'object' && (data as Record<string, unknown>).status === 'incomplete') {
    const details = (data as Record<string, unknown>).incomplete_details;
    const reason = details && typeof details === 'object' && typeof (details as Record<string, unknown>).reason === 'string'
      ? (details as Record<string, string>).reason.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)
      : 'unknown';
    throw new ProviderError('INVALID_OUTPUT', `The provider stopped before completing its response (${reason}). Retry with a lower reasoning budget or another model.`);
  }
  const text = outputText(data);
  if (!text || text.length > 32_000) throw new ProviderError('INVALID_OUTPUT', 'The provider returned an empty or oversized response. Retry the analysis.');
  return { text, usage: tokenUsage(data) };
};

async function requestGemini(settings: ProviderSettings, input: { prompt: string; bytes?: Uint8Array; mimeType?: string; schema: unknown; signal: AbortSignal }) {
  const contents: Array<Record<string, unknown>> = [{ type: 'text', text: input.prompt }];
  if (input.bytes && input.mimeType) contents.push({ type: 'image', data: Buffer.from(input.bytes).toString('base64'), mime_type: input.mimeType });
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.apiKey, 'Api-Revision': '2026-05-20' },
    body: JSON.stringify({
      model: settings.model,
      input: contents,
      response_format: { type: 'text', mime_type: 'application/json', schema: input.schema },
    }),
    signal: input.signal,
  });
  return readResponse(response, 'gemini');
}

async function requestOpenRouter(settings: ProviderSettings, input: { prompt: string; bytes?: Uint8Array; mimeType?: string; schema: unknown; signal: AbortSignal }) {
  const content: Array<Record<string, unknown>> = [{ type: 'input_text', text: input.prompt }];
  if (input.bytes && input.mimeType) {
    content.push({ type: 'input_image', image_url: `data:${input.mimeType};base64,${Buffer.from(input.bytes).toString('base64')}`, detail: 'auto' });
  }
  const response = await fetch('https://openrouter.ai/api/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.apiKey}` },
    body: JSON.stringify({
      model: settings.model,
      instructions: input.prompt.startsWith('REFINEMENT:') ? REFINEMENT_INSTRUCTIONS : ANALYSIS_INSTRUCTIONS,
      input: [{ role: 'user', content }],
      text: { format: { type: 'json_schema', name: 'crossbreed_result', strict: true, schema: input.schema } },
      provider: { require_parameters: true },
      ...(settings.model === 'nvidia/nemotron-3.5-super-vl:free' || settings.model === 'nvidia/nemotron-3.5-super-vl' ? { reasoning: { enabled: false } } : {}),
      max_output_tokens: 5000,
      store: false,
    }),
    signal: input.signal,
  });
  return readResponse(response, 'openrouter');
}

async function requestProvider(settings: ProviderSettings, input: { prompt: string; bytes?: Uint8Array; mimeType?: string; schema: unknown; signal: AbortSignal }) {
  return settings.id === 'gemini' ? requestGemini(settings, input) : requestOpenRouter(settings, input);
}

function parseOutput<T>(text: string, schema: { parse: (value: unknown) => T }): T {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new ProviderError('INVALID_OUTPUT', 'The provider response was not valid JSON. Retry the request.'); }
  try { return schema.parse(value); } catch (error) {
    const issue = error instanceof ZodError ? error.issues[0] : undefined;
    const path = issue?.path.map(String).join('.') || 'response';
    const detail = issue?.message ?? 'The response did not match the supported schema.';
    throw new ProviderError('INVALID_OUTPUT', `The provider response did not match Crossbreed’s design schema at ${path}: ${detail}`.slice(0, 300));
  }
}

function isLocked(locks: TraitLocks, genome: Genome): boolean {
  return TraitGroupSchema.options.every((group) => locks[group] === undefined || JSON.stringify(locks[group]) === JSON.stringify(genome[group]));
}

async function withRetries<T>(work: (attempt: number) => Promise<T>, signal: AbortSignal): Promise<T> {
  const parsedAttempts = Number(process.env.AI_MAX_ATTEMPTS ?? 2);
  const maxAttempts = Math.max(1, Math.min(2, Number.isFinite(parsedAttempts) ? parsedAttempts : 2));
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal.aborted) throw new ProviderError('CANCELLED', 'The request was cancelled.');
    try { return await work(attempt); } catch (error) {
      lastError = error;
      if (signal.aborted) {
        const disconnected = signal.reason instanceof Error && /client disconnected/i.test(signal.reason.message);
        throw new ProviderError(disconnected ? 'CANCELLED' : 'TIMEOUT', disconnected ? 'The request was cancelled.' : 'The provider request timed out. Keep the reference and try again.');
      }
      if (error instanceof ProviderError && !['INVALID_OUTPUT', 'UPSTREAM_FAILURE', 'TIMEOUT'].includes(error.code)) throw error;
      if (attempt + 1 >= maxAttempts) break;
      const retryAfter = error instanceof ProviderError ? error.retryAfterSeconds : undefined;
      await new Promise<void>((resolve, reject) => {
        const delay = Math.min(250 * (2 ** attempt), 1500, retryAfter === undefined ? 1500 : retryAfter * 1000);
        const timer = setTimeout(resolve, delay);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          const disconnected = signal.reason instanceof Error && /client disconnected/i.test(signal.reason.message);
          reject(new ProviderError(disconnected ? 'CANCELLED' : 'TIMEOUT', disconnected ? 'The request was cancelled.' : 'The provider request timed out.'));
        }, { once: true });
      });
    }
  }
  if (lastError instanceof ProviderError) throw lastError;
  if (signal.aborted) {
    const disconnected = signal.reason instanceof Error && /client disconnected/i.test(signal.reason.message);
    throw new ProviderError(disconnected ? 'CANCELLED' : 'TIMEOUT', disconnected ? 'The request was cancelled.' : 'The provider request timed out. Keep the reference and try again.');
  }
  if (lastError instanceof Error && lastError.name === 'AbortError') throw new ProviderError('TIMEOUT', 'The provider request timed out. Keep the reference and try again.');
  throw new ProviderError('UPSTREAM_FAILURE', 'The provider request failed. Retry or choose another configured provider.');
}

export async function analyzeReference(input: { providerId: ProviderId; model?: string; bytes: Uint8Array; mimeType: string; signal: AbortSignal }): Promise<ProviderResult> {
  const settings = providerSettingsFromEnv(input.providerId, input.model);
  if (!settings) throw new ProviderError('NOT_CONFIGURED', `Add a server-side ${input.providerId === 'gemini' ? 'Gemini' : 'OpenRouter'} key and model to enable screenshot analysis.`);
  let retryNote = '';
  const result = await withRetries(async (attempt) => {
    const prompt = `${ANALYSIS_INSTRUCTIONS}\n\nSupported genome schema version 1. Return normalized visual traits. Use this concise correction instruction when present: ${retryNote}`;
    const remote = await requestProvider(settings, { prompt, bytes: input.bytes, mimeType: input.mimeType, schema: ANALYSIS_JSON_SCHEMA, signal: input.signal });
    try { return { parsed: parseOutput(remote.text, AnalysisOutputSchema), usage: remote.usage }; }
    catch (error) {
      if (attempt === 0) retryNote = error instanceof ProviderError ? `${error.message} Correct it and return one JSON object only.` : 'The prior response failed schema validation. Correct the output and return one JSON object only.';
      throw error;
    }
  }, input.signal);
  return { analysis: result.parsed, providerId: settings.id, model: settings.model, promptVersion: PROMPT_VERSION, ...(result.usage ? { usage: result.usage } : {}) };
}

export async function refineGenome(input: RefinementInput & { providerId: ProviderId; model?: string; signal: AbortSignal }): Promise<RefinementResult> {
  const settings = providerSettingsFromEnv(input.providerId, input.model);
  if (!settings) throw new ProviderError('NOT_CONFIGURED', `Add a server-side ${input.providerId === 'gemini' ? 'Gemini' : 'OpenRouter'} key and model to enable AI refinement.`);
  const prompt = `REFINEMENT: ${JSON.stringify({ instruction: input.instruction.slice(0, 500), genome: input.genome, locks: input.locks })}`;
  let retryNote = '';
  const result = await withRetries(async (attempt) => {
    const remote = await requestProvider(settings, { prompt: `${prompt}\n${retryNote}`, schema: REFINEMENT_JSON_SCHEMA, signal: input.signal });
    try {
      const refinement = parseOutput(remote.text, { parse: (value: unknown) => {
        if (!value || typeof value !== 'object') throw new Error('invalid');
        const object = value as Record<string, unknown>;
        if (typeof object.changeSummary !== 'string' || object.changeSummary.length > 300) throw new Error('invalid');
        return { genome: GenomeSchema.parse(object.genome), changeSummary: object.changeSummary };
      } });
      if (!isLocked(input.locks, refinement.genome)) throw new ProviderError('INVALID_OUTPUT', 'The proposed refinement changed a locked trait. Retry or remove the instruction that conflicts with the lock.');
      return refinement;
    } catch (error) {
      if (attempt === 0 && error instanceof ProviderError && error.code === 'INVALID_OUTPUT') retryNote = 'The proposed output violated the schema or a lock. Return a corrected JSON object.';
      throw error;
    }
  }, input.signal);
  return { ...result, providerId: settings.id, model: settings.model };
}
