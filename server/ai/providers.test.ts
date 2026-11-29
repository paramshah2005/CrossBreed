import { afterEach, describe, expect, it, vi } from 'vitest';
import { sampleGenomeA, sampleGenomeB } from '../../src/domain/samples.js';
import { ProviderError } from './contracts.js';
import { analyzeReference, configuredProviders, isConfiguredModel, refineGenome } from './providers.js';

const groups = ['layout', 'typography', 'palette', 'spacing', 'components'] as const;
const validAnalysis = {
  genome: sampleGenomeA,
  confidenceByGroup: Object.fromEntries(groups.map((group) => [group, 0.8])),
  evidenceByGroup: Object.fromEntries(groups.map((group) => [group, 'Visible in the supplied reference.'])),
  approximations: [],
};
const response = (body: unknown, status = 200, headers?: HeadersInit) => new Response(JSON.stringify(body), { status, headers });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('Crossbreed AI adapters', () => {
  it('lists configured comma-separated models and selects the configured default', () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter-key');
    vi.stubEnv('OPENROUTER_MODEL', 'legacy/model');
    vi.stubEnv('OPENROUTER_MODELS', 'provider/model-a, provider/model-b,provider/model-a');
    vi.stubEnv('OPENROUTER_DEFAULT_MODEL', 'provider/model-b');
    const provider = configuredProviders().find((item) => item.id === 'openrouter');
    expect(provider).toMatchObject({ models: ['provider/model-a', 'provider/model-b'], defaultModel: 'provider/model-b' });
    expect(isConfiguredModel('openrouter', 'provider/model-a')).toBe(true);
    expect(isConfiguredModel('openrouter', 'not/configured')).toBe(false);
  });

  it('sends the selected allowlisted model to the provider', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter-key');
    vi.stubEnv('OPENROUTER_MODELS', 'provider/model-a,provider/model-b');
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response({ output_text: JSON.stringify(validAnalysis) }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await analyzeReference({ providerId: 'openrouter', model: 'provider/model-b', bytes: new Uint8Array([1]), mimeType: 'image/webp', signal: new AbortController().signal });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.model).toBe('provider/model-b');
    expect(result.model).toBe('provider/model-b');
  });

  it('sends a bounded inline image to Gemini and validates the normalized schema', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    vi.stubEnv('GEMINI_MODEL', 'configured-gemini-vision');
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response({ output_text: JSON.stringify(validAnalysis), usage: { input_tokens: 120, output_tokens: 80 } }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await analyzeReference({ providerId: 'gemini', bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/webp', signal: new AbortController().signal });
    expect(result.analysis.genome).toEqual(sampleGenomeA);
    expect(result.model).toBe('configured-gemini-vision');
    expect(result.usage?.inputTokens).toBe(120);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/v1beta/interactions');
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('test-gemini-key');
    const body = JSON.parse(String(init?.body));
    expect(body.input[1]).toMatchObject({ type: 'image', mime_type: 'image/webp' });
    expect(body.response_format.mime_type).toBe('application/json');
  });

  it('uses OpenRouter image inputs and schema output without exposing keys in returned data', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter-key');
    vi.stubEnv('OPENROUTER_MODEL', 'configured/vision-model');
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response({
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(validAnalysis) }] }],
      usage: { input_tokens: 55, output_tokens: 68 },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await analyzeReference({ providerId: 'openrouter', bytes: new Uint8Array([3, 2, 1]), mimeType: 'image/webp', signal: new AbortController().signal });
    expect(result.analysis.genome).toEqual(sampleGenomeA);
    expect(result.providerId).toBe('openrouter');
    expect(JSON.stringify(result)).not.toContain('test-openrouter-key');
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://openrouter.ai/api/v1/responses');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-openrouter-key');
    const body = JSON.parse(String(init?.body));
    expect(body.input[0].content[1].image_url).toMatch(/^data:image\/webp;base64,/);
    expect(body.text.format.type).toBe('json_schema');
    expect(body.provider.require_parameters).toBe(true);
  });

  it('disables default reasoning for Nemotron Super VL so the structured result keeps its output budget', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter-key');
    vi.stubEnv('OPENROUTER_MODEL', 'nvidia/nemotron-3.5-super-vl:free');
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response({ output_text: JSON.stringify(validAnalysis) }));
    vi.stubGlobal('fetch', fetchMock);
    await analyzeReference({ providerId: 'openrouter', bytes: new Uint8Array([3, 2, 1]), mimeType: 'image/webp', signal: new AbortController().signal });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.reasoning).toEqual({ enabled: false });
    expect(body.max_output_tokens).toBe(5000);
  });

  it('uses one corrective attempt for malformed structured output', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    vi.stubEnv('GEMINI_MODEL', 'configured-gemini-vision');
    vi.stubEnv('AI_MAX_ATTEMPTS', '2');
    let calls = 0;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response({ output_text: calls++ === 0 ? 'not json' : JSON.stringify(validAnalysis) }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(analyzeReference({ providerId: 'gemini', bytes: new Uint8Array([1]), mimeType: 'image/webp', signal: new AbortController().signal })).resolves.toMatchObject({ analysis: validAnalysis });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(retryBody.input[0].text).toContain('not valid JSON');
  });

  it('returns a safe schema path when both structured responses fail validation', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
    vi.stubEnv('GEMINI_MODEL', 'configured-gemini-vision');
    const invalidAnalysis = { ...validAnalysis, genome: { ...sampleGenomeA, layout: { ...sampleGenomeA.layout, contentWidth: 1600 } } };
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response({ output_text: JSON.stringify(invalidAnalysis) }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(analyzeReference({ providerId: 'gemini', bytes: new Uint8Array([1]), mimeType: 'image/webp', signal: new AbortController().signal }))
      .rejects.toMatchObject({ code: 'INVALID_OUTPUT', message: expect.stringContaining('genome.layout.contentWidth') });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retains Retry-After and does not silently retry rate limited providers', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter-key');
    vi.stubEnv('OPENROUTER_MODEL', 'configured/vision-model');
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response({ error: 'limit' }, 429, { 'retry-after': '12' }));
    vi.stubGlobal('fetch', fetchMock);
    const failure = analyzeReference({ providerId: 'openrouter', bytes: new Uint8Array([1]), mimeType: 'image/webp', signal: new AbortController().signal });
    await expect(failure).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: 12 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a refinement that changes a locked group, then accepts a corrected proposal', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-openrouter-key');
    vi.stubEnv('OPENROUTER_MODEL', 'configured/vision-model');
    let calls = 0;
    const changed = { ...sampleGenomeA, palette: sampleGenomeB.palette };
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response({
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ genome: calls++ === 0 ? changed : sampleGenomeA, changeSummary: 'Adjusted the layout.' }) }] }],
    }));
    vi.stubGlobal('fetch', fetchMock);
    const proposal = await refineGenome({ providerId: 'openrouter', genome: sampleGenomeA, locks: { palette: sampleGenomeA.palette }, instruction: 'Make the hero more compact.', signal: new AbortController().signal });
    expect(proposal.genome.palette).toEqual(sampleGenomeA.palette);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(retryBody.input[0].content[0].text).toContain('violated the schema or a lock');
  });

  it('normalizes unavailable credentials without making an upstream request', async () => {
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GEMINI_MODEL', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(analyzeReference({ providerId: 'gemini', bytes: new Uint8Array([1]), mimeType: 'image/webp', signal: new AbortController().signal })).rejects.toBeInstanceOf(ProviderError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
