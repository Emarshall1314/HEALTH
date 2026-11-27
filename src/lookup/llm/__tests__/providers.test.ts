// Response shapes below are hand-written from each provider's documented format, not recorded calls.
import { extractJson } from '../prompt';
import { anthropicSeenUrls, askProvider, compatibleParse, geminiParse, openaiParse } from '../providers';

const answer = { summary: 'x', history_of_use: 'novel', evidence_level: 'limited', domains: 'food', flags: [] };

const fakeFetch = (responses: unknown[], calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = []) =>
  (async (url: string, init: { body: string; headers: Record<string, string> }) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    const r = responses.shift();
    return { ok: true, status: 200, text: async () => JSON.stringify(r) };
  }) as unknown as typeof fetch;

describe('providers', () => {
  it('Anthropic: continues after pause_turn, collects searched URLs, reads the strict tool call', async () => {
    const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
    const f = fakeFetch([
      { stop_reason: 'pause_turn', content: [{ type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: 'https://www.fda.gov/a' }] }] },
      { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'record_evidence', input: answer }] },
    ], calls);
    const r = await askProvider({ provider: 'anthropic', model: 'claude-opus-5-5', apiKey: 'k' }, { name: 'Glycerin' }, f);
    expect(r).toEqual({ json: answer, seenUrls: ['https://www.fda.gov/a'] });
    expect(calls).toHaveLength(2);
    expect(calls[0].headers['x-api-key']).toBe('k');
    expect((calls[0].body.tools as { type?: string; strict?: boolean }[]).map((t) => t.type ?? (t.strict ? 'strict' : ''))).toEqual(['web_search_20260209', 'strict']);
    expect(calls[0].body).not.toHaveProperty('temperature');
  });

  it('Anthropic: refusal is an error, not an answer', async () => {
    await expect(askProvider({ provider: 'anthropic', model: 'm', apiKey: 'k' }, { name: 'x' }, fakeFetch([{ stop_reason: 'refusal', content: [] }]))).rejects.toThrow(/declined/);
  });

  it('OpenAI: sources from web search calls and citations', () => {
    const r = openaiParse({ output: [
      { type: 'web_search_call', action: { sources: [{ url: 'https://efsa.europa.eu/a' }] } },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer), annotations: [{ type: 'url_citation', url: 'https://www.fda.gov/b' }] }] },
    ] });
    expect(r.seenUrls).toEqual(['https://efsa.europa.eu/a', 'https://www.fda.gov/b']);
    expect(r.json).toEqual(answer);
  });

  it('Gemini: JSON from text, searched domains from grounding chunks', () => {
    const r = geminiParse({ candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify(answer) + '\n```' }] }, groundingMetadata: { groundingChunks: [{ web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/x', title: 'fda.gov' } }] } }] });
    expect(r.seenHosts).toEqual(['fda.gov']);
    expect(r.json).toEqual(answer);
  });

  it('OpenAI-compatible: only the reference pages the app supplied count as retrieved', () => {
    const r = compatibleParse({ choices: [{ message: { content: 'Here: ' + JSON.stringify(answer) } }] }, ['https://pubchem.ncbi.nlm.nih.gov/compound/6019']);
    expect(r.seenUrls).toEqual(['https://pubchem.ncbi.nlm.nih.gov/compound/6019']);
  });

  it('OpenAI-compatible needs a base URL', async () => {
    await expect(askProvider({ provider: 'openai-compatible', model: 'm', apiKey: '' }, { name: 'x' }, fakeFetch([]))).rejects.toThrow(/base URL/);
  });

  it('extractJson tolerates prose and fences', () => {
    expect(extractJson('Sure!\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => extractJson('no json')).toThrow();
  });

  it('anthropicSeenUrls ignores non-result blocks', () => {
    expect(anthropicSeenUrls([{ type: 'text', text: 'https://x.com' }])).toEqual([]);
  });
});
