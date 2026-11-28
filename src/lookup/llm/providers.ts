// Provider adapters over plain HTTP (React Native has fetch; no provider SDK runs there reliably).
// Each returns the answer JSON plus the URLs it actually retrieved, for validate.ts to check.
import { EVIDENCE_SCHEMA, extractJson, SYSTEM_PROMPT, userMessage } from './prompt';
import type { EvidenceRequest, LlmConfig, LlmTask, Provider, ProviderAnswer, ProviderId } from './types';

async function post(fetchImpl: typeof fetch, url: string, headers: Record<string, string>, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try { const e = JSON.parse(text); msg = e.error?.message ?? e.message ?? msg; } catch { /* keep text */ }
    throw new Error(`${res.status}: ${msg}`);
  }
  return JSON.parse(text);
}

// ------------------------------------------------------------ Anthropic (Claude)
type Block = Record<string, unknown> & { type: string };

/** The evidence-gathering task (flags, evidence level). */
export function evidenceTask(req: EvidenceRequest): LlmTask {
  return {
    system: SYSTEM_PROMPT, user: (jsonInText) => userMessage(req, jsonInText), schema: EVIDENCE_SCHEMA,
    toolName: 'record_evidence', toolDescription: 'Record the evidence you found for this ingredient. Call exactly once, after searching.',
    contextUrls: (req.context ?? []).map((c) => c.url),
  };
}

const recordTool = (t: LlmTask) => ({ name: t.toolName, description: t.toolDescription, strict: true, input_schema: t.schema });

export function anthropicSeenUrls(content: Block[]): string[] {
  const urls: string[] = [];
  for (const b of content) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content as Block[]) if (r.type === 'web_search_result' && typeof r.url === 'string') urls.push(r.url);
    }
    if (b.type === 'web_fetch_tool_result' && typeof (b.content as Record<string, unknown>)?.url === 'string') urls.push((b.content as Record<string, string>).url);
  }
  return urls;
}

const anthropic: Provider = {
  id: 'anthropic', label: 'Anthropic (Claude)', searches: true, defaultModel: 'claude-opus-5-5', modelHint: 'e.g. claude-opus-5-5',
  async ask(cfg, task, fetchImpl) {
    const messages: unknown[] = [{ role: 'user', content: task.user(false) }];
    const seen: string[] = [];
    // pause_turn = the server-side search loop wants another round; send the turn back to continue.
    for (let round = 0; round < 4; round++) {
      const res = await post(fetchImpl, 'https://api.anthropic.com/v1/messages', { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' }, {
        model: cfg.model, max_tokens: 16000, system: task.system, messages,
        tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }, recordTool(task)],
        tool_choice: { type: 'auto' },
      });
      const content = (res.content ?? []) as Block[];
      seen.push(...anthropicSeenUrls(content));
      if (res.stop_reason === 'refusal') throw new Error('The model declined this request');
      const call = content.find((b) => b.type === 'tool_use' && b.name === task.toolName);
      if (call) return { json: call.input, seenUrls: [...seen, ...task.contextUrls] };
      messages.push({ role: 'assistant', content });
      if (res.stop_reason !== 'pause_turn') messages.push({ role: 'user', content: `Call ${task.toolName} now with what you found.` });
    }
    throw new Error('No answer after several rounds');
  },
};

// ------------------------------------------------------------ OpenAI (Responses API with web search)
export function openaiParse(res: Record<string, unknown>): ProviderAnswer {
  const seen: string[] = [];
  let text = '';
  for (const item of (res.output ?? []) as Block[]) {
    if (item.type === 'web_search_call') {
      const sources = ((item.action as Record<string, unknown>)?.sources ?? []) as { url?: string }[];
      for (const s of sources) if (s.url) seen.push(s.url);
    }
    if (item.type === 'message') {
      for (const c of (item.content ?? []) as Block[]) {
        if (c.type === 'output_text') {
          text += c.text as string;
          for (const a of (c.annotations ?? []) as Block[]) if (a.type === 'url_citation' && typeof a.url === 'string') seen.push(a.url);
        }
        if (c.type === 'refusal') throw new Error('The model declined this request');
      }
    }
  }
  return { json: extractJson(text), seenUrls: seen };
}

const openai: Provider = {
  id: 'openai', label: 'OpenAI', searches: true, defaultModel: '', modelHint: 'a current model with web search, e.g. gpt-5',
  async ask(cfg, task, fetchImpl) {
    const res = await post(fetchImpl, 'https://api.openai.com/v1/responses', { Authorization: `Bearer ${cfg.apiKey}` }, {
      model: cfg.model, instructions: task.system, input: task.user(false),
      tools: [{ type: 'web_search' }], include: ['web_search_call.action.sources'],
      text: { format: { type: 'json_schema', name: task.toolName, schema: task.schema, strict: true } },
    });
    const a = openaiParse(res);
    return { ...a, seenUrls: [...a.seenUrls, ...task.contextUrls] };
  },
};

// ------------------------------------------------------------ Google Gemini (Google Search grounding)
export function geminiParse(res: Record<string, unknown>): ProviderAnswer {
  const cand = ((res.candidates ?? []) as Record<string, unknown>[])[0];
  if (!cand) throw new Error('No answer');
  const parts = ((cand.content as Record<string, unknown>)?.parts ?? []) as { text?: string }[];
  const text = parts.map((p) => p.text ?? '').join('');
  const chunks = ((cand.groundingMetadata as Record<string, unknown>)?.groundingChunks ?? []) as { web?: { uri?: string; title?: string } }[];
  // Grounding links are Google redirect URLs; the chunk title carries the source's domain.
  const hosts = chunks.map((c) => c.web?.title ?? '').filter((t) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(t));
  return { json: extractJson(text), seenUrls: chunks.map((c) => c.web?.uri ?? '').filter(Boolean), seenHosts: hosts };
}

const gemini: Provider = {
  id: 'gemini', label: 'Google Gemini', searches: true, defaultModel: '', modelHint: 'a current model with Google Search, e.g. gemini-2.5-pro',
  async ask(cfg, task, fetchImpl) {
    const res = await post(fetchImpl, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`, { 'x-goog-api-key': cfg.apiKey }, {
      systemInstruction: { parts: [{ text: task.system }] },
      contents: [{ role: 'user', parts: [{ text: task.user(true) }] }],
      tools: [{ google_search: {} }],
    });
    const a = geminiParse(res);
    return { ...a, seenUrls: [...a.seenUrls, ...task.contextUrls] };
  },
};

// ------------------------------------------------------------ Any OpenAI-compatible endpoint (OpenRouter, Ollama, LM Studio, ...)
export function compatibleParse(res: Record<string, unknown>, contextUrls: string[]): ProviderAnswer {
  const msg = (((res.choices ?? []) as Record<string, unknown>[])[0]?.message ?? {}) as { content?: string };
  // No search: the only pages it "retrieved" are the ones the app handed it.
  return { json: extractJson(msg.content ?? ''), seenUrls: contextUrls };
}

const compatible: Provider = {
  id: 'openai-compatible', label: 'Other (OpenAI-compatible)', searches: false, defaultModel: '', modelHint: 'the model name your service uses',
  async ask(cfg, task, fetchImpl) {
    if (!cfg.baseUrl) throw new Error('Set the base URL for this service');
    const res = await post(fetchImpl, `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`, cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}, {
      model: cfg.model,
      messages: [{ role: 'system', content: task.system }, { role: 'user', content: task.user(true) }],
      response_format: { type: 'json_object' },
    });
    return compatibleParse(res, task.contextUrls);
  },
};

export const PROVIDERS: Record<ProviderId, Provider> = { anthropic, openai, gemini, 'openai-compatible': compatible };

/** Evidence for an ingredient (flags, evidence level). */
export function askProvider(cfg: LlmConfig, req: EvidenceRequest, fetchImpl: typeof fetch = fetch): Promise<ProviderAnswer> {
  return PROVIDERS[cfg.provider].ask(cfg, evidenceTask(req), fetchImpl);
}

/** Any structured task (e.g. the ingredient profile in about.ts). */
export function askTask(cfg: LlmConfig, task: LlmTask, fetchImpl: typeof fetch = fetch): Promise<ProviderAnswer> {
  return PROVIDERS[cfg.provider].ask(cfg, task, fetchImpl);
}
