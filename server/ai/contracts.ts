import type { AnalysisOutput, Genome, TraitLocks } from '../../src/domain/schema.js';

export type ProviderId = 'gemini' | 'openrouter';
export type NormalizedErrorCode = 'NOT_CONFIGURED' | 'UNAUTHORIZED' | 'RATE_LIMITED' | 'MODEL_UNAVAILABLE' | 'UNSUPPORTED_IMAGE' | 'INVALID_OUTPUT' | 'TIMEOUT' | 'UPSTREAM_FAILURE' | 'CANCELLED';

export interface ProviderSettings {
  id: ProviderId;
  model: string;
  apiKey: string;
}

export interface ProviderResult {
  analysis: AnalysisOutput;
  providerId: ProviderId;
  model: string;
  promptVersion: string;
  usage?: { inputTokens?: number; outputTokens?: number };
}

export interface RefinementResult {
  genome: Genome;
  changeSummary: string;
  providerId: ProviderId;
  model: string;
}

export class ProviderError extends Error {
  constructor(
    public readonly code: NormalizedErrorCode,
    message: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface RefinementInput {
  genome: Genome;
  locks: TraitLocks;
  instruction: string;
}
