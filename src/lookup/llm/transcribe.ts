// The AI as a backup label reader: the photo of the list goes to your provider, which copies the text exactly.
// A transcription, not an answer: the review screen shows it to check, and it's scored like any other reading.
// Plain HTTP per provider, like providers.ts.
import type { LlmConfig } from './types';

export type ReadPurpose = 'label' | 'nutrition';

const SYSTEM = 'You copy text from photos of product labels exactly as printed. You never translate, correct, complete or add anything.';

export function transcribePrompt(purpose: ReadPurpose): string {
  return purpose === 'nutrition'
    ? 'Copy the nutrition table in this photo: one row per line, the nutrient name and every amount on that row (per 100 g / 100 ml and per serving, with units and % values), exactly as printed. Write [?] for anything you cannot read. Reply with the table only, or NONE if there is no nutrition table.'
    : 'Copy the ingredient list in this photo exactly as printed, starting at its heading ("Ingredients:" or the same word in another language): the same words, spelling, order, commas, brackets and percentages. If the list is printed in several languages, copy each one. Write [?] for a word you cannot read; never guess a word. Reply with the list only, or NONE if there is no ingredient list.';
}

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

type Part = Record<string, unknown> & { type?: string; text?: string };

/** The text the provider read from the photo (JPEG, base64), '' when it found none. */
export async function transcribeImage(cfg: LlmConfig, jpegBase64: string, purpose: ReadPurpose, fetchImpl: typeof fetch = fetch): Promise<string> {
  const prompt = transcribePrompt(purpose);
  let text = '';
  switch (cfg.provider) {
    case 'anthropic': {
      const res = await post(fetchImpl, 'https://api.anthropic.com/v1/messages', { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' }, {
        model: cfg.model, max_tokens: 16000, system: SYSTEM,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpegBase64 } },
          { type: 'text', text: prompt },
        ] }],
      });
      if (res.stop_reason === 'refusal') throw new Error('The model declined to read this photo');
      text = ((res.content ?? []) as Part[]).filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
      break;
    }
    case 'openai': {
      const res = await post(fetchImpl, 'https://api.openai.com/v1/responses', { Authorization: `Bearer ${cfg.apiKey}` }, {
        model: cfg.model, instructions: SYSTEM,
        input: [{ role: 'user', content: [
          { type: 'input_image', image_url: `data:image/jpeg;base64,${jpegBase64}` },
          { type: 'input_text', text: prompt },
        ] }],
      });
      for (const item of (res.output ?? []) as Part[]) {
        if (item.type !== 'message') continue;
        for (const c of (item.content ?? []) as Part[]) {
          if (c.type === 'refusal') throw new Error('The model declined to read this photo');
          if (c.type === 'output_text') text += c.text ?? '';
        }
      }
      break;
    }
    case 'gemini': {
      const res = await post(fetchImpl, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`, { 'x-goog-api-key': cfg.apiKey }, {
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: jpegBase64 } }, { text: prompt }] }],
      });
      const cand = ((res.candidates ?? []) as Record<string, unknown>[])[0];
      text = (((cand?.content as Record<string, unknown>)?.parts ?? []) as Part[]).map((p) => p.text ?? '').join('');
      break;
    }
    case 'openai-compatible': {
      if (!cfg.baseUrl) throw new Error('Set the base URL for this service');
      const res = await post(fetchImpl, `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`, cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}, {
        model: cfg.model,
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: [
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpegBase64}` } },
          { type: 'text', text: prompt },
        ] }],
      });
      text = ((((res.choices ?? []) as Record<string, unknown>[])[0]?.message ?? {}) as { content?: string }).content ?? '';
      break;
    }
  }
  text = text.trim().replace(/^```[a-z]*\n?|\n?```$/g, '').trim();
  return /^none\.?$/i.test(text) ? '' : text;
}
