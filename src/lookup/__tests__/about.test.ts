import { migrate } from '../../data/db';
import { seedCopy } from '../../test-utils/fakeExpoDb';
import { cachedAbout, fetchAbout, offlineAbout, trimExtract } from '../about';
import type { LlmConfig } from '../llm/types';

const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => body, text: async () => JSON.stringify(body) });
const oats = { id: 'oat', canonical_name: 'oat', category: 'food', domains: 'food' as const, evidence_level: 'moderate' as const, history_of_use: 'traditional' as const, status: 'provisional' as const, origin: 'seed' as const, wikidata: 'Q165137' };
const llm: LlmConfig = { provider: 'openai-compatible', model: 'm', apiKey: '', baseUrl: 'https://llm.local/v1' };

const fakeFetch = (async (url: string) => {
  if (url.includes('wikidata.org')) return json({ entities: { Q165137: { sitelinks: { enwiki: { title: 'Oat' } } } } });
  if (url.includes('wikipedia.org/api/rest_v1/page/summary/Oat')) return json({ type: 'standard', title: 'Oat', extract: 'The oat (Avena sativa), sometimes called the common oat, is a species of cereal grain grown for its seed. Oats are used for human food. Oats were domesticated later than wheat. Extra sentence.', content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Oat' } } });
  if (url.startsWith('https://llm.local')) return json({ choices: [{ message: { content: JSON.stringify({ summary: 'A cereal grain.', origin: 'The seed of the oat plant, Avena sativa.', history: 'Cultivated for about 3,000 years.', manufacturing: 'Hulled, steamed and rolled flat.', sources: ['https://en.wikipedia.org/wiki/Oat', 'https://invented.example.com/oats'] }) } }] });
  return json({}, false);
}) as unknown as typeof fetch;

describe('ingredient profile', () => {
  it('Wikipedia via Wikidata, then the AI fills origin, history and manufacture from pages it read', async () => {
    const db = seedCopy();
    await migrate(db);
    const a = await fetchAbout(db, oats, { llm, fetchImpl: fakeFetch, now: new Date('2026-11-28T00:00:00Z') });
    expect(a.summary).toBe('The oat (Avena sativa), sometimes called the common oat, is a species of cereal grain grown for its seed. Oats are used for human food. Oats were domesticated later than wheat.');
    expect(a).toMatchObject({ origin: 'The seed of the oat plant, Avena sativa.', history: 'Cultivated for about 3,000 years.', manufacturing: 'Hulled, steamed and rolled flat.', provider: 'wikipedia+ai' });
    expect(a.sources).toEqual([{ url: 'https://en.wikipedia.org/wiki/Oat', label: 'Wikipedia' }]); // the invented source is dropped
    expect(cachedAbout(db, 'oat', new Date('2027-01-01T00:00:00Z'))?.history).toBe('Cultivated for about 3,000 years.');
    expect(cachedAbout(db, 'oat', new Date('2027-03-15T00:00:00Z'))).toBeNull(); // 90 days later: refetched
  });

  it('without an AI: just the Wikipedia summary', async () => {
    const db = seedCopy();
    await migrate(db);
    const a = await fetchAbout(db, oats, { fetchImpl: fakeFetch });
    expect(a).toMatchObject({ provider: 'wikipedia', origin: null });
  });

  it('offline before any fetch: what the database knows', () => {
    expect(offlineAbout({ ...oats, summary: undefined }).history).toBe('Eaten or used for centuries.');
  });

  it('trims extracts to three sentences and drops pronunciations', () => {
    expect(trimExtract('Glycerol (/ˈɡlɪsərɒl/) is a polyol. It is sweet. It is viscous. It is used widely.')).toBe('Glycerol is a polyol. It is sweet. It is viscous.');
  });
});
