// AI provider settings. The API key is kept in the phone's secure storage (Android Keystore),
// everything else in the database.
import type { SQLiteDatabase } from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';

import { getSetting, setSetting } from '../../data/db';
import { PROVIDERS } from './providers';
import type { LlmConfig, ProviderId } from './types';

const KEY_PREFIX = 'llm_api_key_';

export interface LlmSettings { enabled: boolean; provider: ProviderId; model: string; baseUrl: string; hasKey: boolean }

export async function loadLlmSettings(db: SQLiteDatabase): Promise<LlmSettings> {
  const provider = (getSetting(db, 'llm_provider') as ProviderId | null) ?? 'anthropic';
  const key = await SecureStore.getItemAsync(KEY_PREFIX + provider);
  return {
    enabled: getSetting(db, 'llm_enabled') === '1',
    provider,
    model: getSetting(db, `llm_model_${provider}`) ?? PROVIDERS[provider].defaultModel,
    baseUrl: getSetting(db, 'llm_base_url') ?? '',
    hasKey: !!key,
  };
}

export async function saveLlmSettings(db: SQLiteDatabase, s: { enabled: boolean; provider: ProviderId; model: string; baseUrl: string; apiKey?: string }) {
  setSetting(db, 'llm_enabled', s.enabled ? '1' : '0');
  setSetting(db, 'llm_provider', s.provider);
  setSetting(db, `llm_model_${s.provider}`, s.model.trim());
  setSetting(db, 'llm_base_url', s.baseUrl.trim());
  if (s.apiKey !== undefined && s.apiKey.trim()) await SecureStore.setItemAsync(KEY_PREFIX + s.provider, s.apiKey.trim());
}

export async function forgetKey(provider: ProviderId) {
  await SecureStore.deleteItemAsync(KEY_PREFIX + provider);
}

/** The config to use, or null if the AI is off or not set up. */
export async function activeLlmConfig(db: SQLiteDatabase): Promise<LlmConfig | null> {
  const s = await loadLlmSettings(db);
  if (!s.enabled || !s.model) return null;
  const apiKey = (await SecureStore.getItemAsync(KEY_PREFIX + s.provider)) ?? '';
  if (!apiKey && s.provider !== 'openai-compatible') return null;
  return { provider: s.provider, model: s.model, apiKey, ...(s.baseUrl && { baseUrl: s.baseUrl }) };
}
