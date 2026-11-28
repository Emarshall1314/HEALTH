// Unknowns resolve when back online; AI output is validated and cached 90 days; curated is never overwritten.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { getProduct, ingredientStore, migrate, recordUnknowns, setEntryUsed } from '../../data/db';
import { analyse } from '../../pipeline';
import { seedCopy } from '../../test-utils/fakeExpoDb';
import type { LlmConfig } from '../llm/types';
import { applyEvidence, assessWithCache, resolvePending } from '../resolver';

const fx = (f: string) => readFileSync(join(__dirname, '../../../fixtures/tier2', f), 'utf8');
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });

const llm: LlmConfig = { provider: 'openai-compatible', model: 'test-model', apiKey: 'k', baseUrl: 'https://llm.local/v1' };
let llmCalls = 0;

/** Routes requests to canned PubChem / OFF / LLM responses. */
const fakeFetch = (async (url: string, init?: { body?: string }) => {
  if (url.includes('taxonomy_suggestions')) return json({ suggestions: [] });
  if (url.includes('/compound/name/acetaldehyde/property/Title')) return json({ PropertyTable: { Properties: [{ CID: 177, Title: 'Acetaldehyde' }] } });
  if (url.includes('/compound/cid/177/synonyms')) return json({ InformationList: { Information: [{ CID: 177, Synonym: ['ACETALDEHYDE', '75-07-0', 'Ethanal'] }] } });
  if (url.includes('/compound/cid/177/description')) return json({ InformationList: { Information: [{ CID: 177, Description: 'Acetaldehyde is an aldehyde used as a flavouring.' }] } });
  if (url.includes('/compound/name/pyridoxine%20hcl/property/Title')) return json(JSON.parse(fx('pubchem_title_pyridoxine.json')));
  if (url.includes('/compound/cid/6019/synonyms')) return json(JSON.parse(fx('pubchem_synonyms_6019.json')));
  if (url.includes('/compound/cid/6019/description')) return json(JSON.parse(fx('pubchem_description_6019.json')));
  if (url.includes('pubchem')) return json(JSON.parse(fx('pubchem_404.json')), 404);
  if (url.startsWith('https://llm.local')) {
    llmCalls++;
    const sent = JSON.parse(init!.body!);
    const pages = [...(sent.messages[1].content as string).matchAll(/<page url="([^"]+)">/g)].map((m) => m[1]);
    return json({ choices: [{ message: { content: JSON.stringify({
      summary: 'Test summary.', history_of_use: 'long_commercial', evidence_level: pages.length ? 'moderate' : 'robust', domains: 'food',
      flags: pages.length ? [{ authority: 'EU ED list', classification: 'under assessment', route: 'any', source_url: pages[0] }] : [{ authority: 'IARC', classification: 'Group 1', route: 'any', source_url: 'https://made-up.example/iarc' }],
    }) } }] });
  }
  throw new Error(`unexpected ${url}`);
}) as unknown as typeof fetch;

describe('resolver over the shipped seed', () => {
  const db = seedCopy();
  const t0 = new Date('2026-11-27T12:00:00Z');

  beforeAll(async () => { await migrate(db); });

  it('identifies unknowns online, attaches hazard-index flags, and has the AI fill in the rest', async () => {
    recordUnknowns(db, ['acetaldehyde', 'pyridoxine hcl', 'xqzzt']);
    const r = await resolvePending(db, { fetchImpl: fakeFetch, llm, now: t0 });
    expect(r).toMatchObject({ checked: 3, offline: false, stillUnknown: 1 });

    const store = ingredientStore(db);
    const a = store.findExact('acetaldehyde')!;
    expect(a).toMatchObject({ canonical_name: 'Acetaldehyde', cas_number: '75-07-0', origin: 'LLM', status: 'provisional', evidence_level: 'moderate' });
    const flags = store.flagsFor(a.id);
    expect(flags.find((f) => f.authority === 'IARC')).toMatchObject({ classification: 'Group 2B', source_url: expect.stringMatching(/iarc/) });
    expect(flags.find((f) => f.detail?.startsWith('AI-assessed'))).toMatchObject({ source_url: 'https://pubchem.ncbi.nlm.nih.gov/compound/177' });
  });

  it('a name nothing can identify is not invented, even when the AI makes a claim', () => {
    expect(ingredientStore(db).findExact('xqzzt')).toBeUndefined();
    expect(db.getFirstSync("SELECT status, attempts FROM unknowns WHERE normalized = 'xqzzt'")).toEqual({ status: 'pending', attempts: 1 });
  });

  it('the result now scores the ingredient instead of showing it as unknown', () => {
    const r = analyse({ ingredientsText: 'Water, Acetaldehyde', useType: 'ingested', homeMarket: 'CA', today: '2026-11-27' }, ingredientStore(db));
    expect(r.ingredients.unknowns).toEqual([]);
    expect(r.ingredients.topConcerns[0]).toMatchObject({ ingredient: 'Acetaldehyde', concern: { label: 'possible carcinogen (IARC 2B)' } });
  });

  it('AI answers are reused for 90 days, then looked up again', async () => {
    const before = llmCalls;
    await assessWithCache(db, llm, { name: 'Acetaldehyde' }, new Date('2027-02-20T00:00:00Z'), fakeFetch);
    expect(llmCalls).toBe(before);
    const r = await resolvePending(db, { fetchImpl: fakeFetch, llm, now: new Date('2027-02-27T12:00:00Z') });
    expect(r.aiRefreshed).toBeGreaterThanOrEqual(1);
    expect(llmCalls).toBeGreaterThan(before);
  });

  it('never overwrites a curated entry', async () => {
    const id = ingredientStore(db).findExact('acetaldehyde')!.id;
    db.runSync("UPDATE ingredients SET status = 'curated', summary = 'Mine.' WHERE id = ?", id);
    const v = await assessWithCache(db, llm, { name: 'Acetaldehyde' }, new Date('2027-03-01T00:00:00Z'), fakeFetch);
    expect(applyEvidence(db, id, v, llm, new Date('2027-03-01T00:00:00Z'))).toBe(false);
    expect(db.getFirstSync('SELECT summary FROM ingredients WHERE id = ?', id)).toEqual({ summary: 'Mine.' });
  });

  it('offline: stops quietly and keeps the unknown for next time', async () => {
    recordUnknowns(db, ['qzvbx quorrate']);
    const offline = (async () => { throw new Error('Network request failed'); }) as unknown as typeof fetch;
    const r = await resolvePending(db, { fetchImpl: offline, llm: null, now: new Date('2027-03-02T00:00:00Z') });
    expect(r.offline).toBe(true);
    expect(db.getFirstSync("SELECT status FROM unknowns WHERE normalized = 'qzvbx quorrate'")).toEqual({ status: 'pending' });
    expect(getProduct(db, 'none')).toBeNull();
  });

  it("\"Don't use\" sticks: not refreshed, not re-created under a new entry, and can be undone", async () => {
    const id = ingredientStore(db).findExact('acetaldehyde')!.id;
    db.runSync("UPDATE ingredients SET status = 'provisional' WHERE id = ?", id);
    setEntryUsed(db, id, false);
    expect(ingredientStore(db).findExact('acetaldehyde')).toBeUndefined();

    db.runSync("UPDATE unknowns SET status = 'pending', last_attempt = NULL WHERE normalized = 'acetaldehyde'");
    const r = await resolvePending(db, { fetchImpl: fakeFetch, llm, now: new Date('2028-01-01T00:00:00Z') });
    expect(r.aiRefreshed).toBe(0);
    expect(db.getFirstSync('SELECT status FROM ingredients WHERE id = ?', id)).toEqual({ status: 'rejected' });
    expect(db.getFirstSync("SELECT count(*) AS n FROM ingredients WHERE cas_number = '75-07-0'")).toEqual({ n: 1 });
    expect(db.getFirstSync("SELECT status FROM unknowns WHERE normalized = 'acetaldehyde'")).toEqual({ status: 'ignored' });

    setEntryUsed(db, id, true);
    expect(ingredientStore(db).findExact('acetaldehyde')).toMatchObject({ id, status: 'provisional' });
  });
});
