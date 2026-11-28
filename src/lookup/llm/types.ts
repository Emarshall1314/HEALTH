// Any AI provider can gather evidence. It never scores: the engine does that from the flags.
import type { Domain, EvidenceLevel, HistoryOfUse, Route } from '../../engine/types';

export type ProviderId = 'anthropic' | 'openai' | 'gemini' | 'openai-compatible';

export interface LlmConfig {
  provider: ProviderId;
  model: string;
  apiKey: string;
  /** openai-compatible only, e.g. https://openrouter.ai/api/v1 or http://192.168.1.20:11434/v1 */
  baseUrl?: string;
}

export interface EvidenceFlag {
  authority: string;
  classification: string;
  route: Route;
  source_url: string;
}

export interface Evidence {
  summary: string;
  history_of_use: HistoryOfUse;
  evidence_level: EvidenceLevel;
  domains: Domain;
  flags: EvidenceFlag[];
}

/** What to assess. `context` holds reference pages the app fetched itself (used by providers without search). */
export interface EvidenceRequest {
  name: string;
  inci?: string;
  eNumber?: string;
  cas?: string;
  context?: { url: string; text: string }[];
}

/** A provider's raw answer plus every URL it actually retrieved. */
export interface ProviderAnswer {
  json: unknown;
  seenUrls: string[];
  /** Gemini returns redirect links; it reports the domains it searched instead. */
  seenHosts?: string[];
}

/** One structured request: the same shape works for every provider. */
export interface LlmTask {
  system: string;
  /** The user message; `jsonInText` = the provider has no structured output, so ask for JSON in the text. */
  user(jsonInText: boolean): string;
  schema: object;
  toolName: string;
  toolDescription: string;
  /** Reference pages the app supplied; they count as "retrieved". */
  contextUrls: string[];
}

export interface Provider {
  id: ProviderId;
  label: string;
  /** Can search the web itself. Without it, the app supplies reference pages. */
  searches: boolean;
  defaultModel: string;
  modelHint: string;
  ask(cfg: LlmConfig, task: LlmTask, fetchImpl: typeof fetch): Promise<ProviderAnswer>;
}
