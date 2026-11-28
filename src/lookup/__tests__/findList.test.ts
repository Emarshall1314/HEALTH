// Ingredient lists that aren't on the product: found online, and checked before they're used.
import { answerCache, ingredientStore, migrate } from '../../data/db';
import { seedCopy } from '../../test-utils/fakeExpoDb';
import { checkListAnswer, findListOnline, listOnPage, nameSimilarity, pageText, pickSameProduct, type ProductHit } from '../findList';
import type { LlmConfig } from '../llm/types';

const MASCARA = 'Aqua, Paraffin, Cera Alba, Copernicia Cerifera Cera, Glyceryl Stearate, Stearic Acid, Phenoxyethanol, Tocopherol [+/- CI 77499]';
const want = { name: 'Lash Sensational Mascara', brand: 'Maybelline', barcode: '0041554000001', productType: 'beauty' as const };
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

describe('finding an ingredient list online', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const store = () => ingredientStore(db);

  it('name similarity: same product scores high, a different one low', () => {
    expect(nameSimilarity('Maybelline Lash Sensational Mascara', 'Maybelline New York Lash Sensational Washable Mascara')).toBeGreaterThan(0.7);
    expect(nameSimilarity('Maybelline Lash Sensational Mascara', 'Maybelline Fit Me Foundation')).toBeLessThan(0.4);
  });

  it('the same product under another barcode, with a list, is used; other products are not', () => {
    const hits: ProductHit[] = [
      { barcode: '1', name: 'Fit Me Matte Foundation', brand: 'Maybelline', productType: 'beauty', ingredientsText: 'Aqua, Dimethicone, Glycerin, Talc', source: 'OBF', url: 'https://world.openbeautyfacts.org/product/1' },
      { barcode: want.barcode, name: 'Lash Sensational Mascara', brand: 'Maybelline', productType: 'beauty', ingredientsText: null, source: 'OBF', url: 'x' },
      { barcode: '3', name: 'Lash Sensational Mascara Very Black', brand: 'Maybelline', productType: 'beauty', ingredientsText: MASCARA, source: 'OBF', url: 'https://world.openbeautyfacts.org/product/3' },
    ];
    expect(pickSameProduct(want, hits, store())?.barcode).toBe('3');
    expect(pickSameProduct({ ...want, name: 'Colossal Mascara' }, hits, store())).toBeNull();
    // Waterproof is a different formula.
    const wp = hits.map((h) => (h.barcode === '3' ? { ...h, name: 'Lash Sensational Mascara Very Black Waterproof' } : h));
    expect(pickSameProduct(want, wp, store())).toBeNull();
  });

  const answer = (over: Record<string, unknown> = {}, seen = ['https://incidecoder.com/products/maybelline-lash-sensational']) => ({
    json: { found: true, product_name: 'Maybelline Lash Sensational Mascara', ingredients: MASCARA, source_url: 'https://incidecoder.com/products/maybelline-lash-sensational', ...over },
    seenUrls: seen,
  });
  const page = pageText(`<html><body><h1>Lash Sensational</h1><div>${MASCARA.toUpperCase()}</div></body></html>`);

  it('a list that is on the cited page is accepted and marked checked', () => {
    expect(listOnPage(MASCARA, page)).toBeGreaterThan(0.9);
    expect(checkListAnswer(answer(), want, store(), page)).toMatchObject({ ok: true, list: { host: 'incidecoder.com', checked: true, via: 'AI' } });
  });

  it.each([
    ['a page the AI never retrieved', answer({}, ['https://other.example/x']), page, /not among the pages/],
    ['a list that is not on the page', answer(), pageText('<p>Aqua, Something Else, Nothing Here</p>'), /isn't on the page/],
    ['a different product', answer({ product_name: 'Garnier Micellar Water' }), page, /different product/],
    ['found=false', answer({ found: false }), page, /did not find/],
    ['a blocked page on an unknown site', answer({ source_url: 'https://random-blog.example/post' }, ['https://random-blog.example/post']), null, /Couldn't check/],
  ])('rejects %s', (_label, a, p, why) => {
    const v = checkListAnswer(a, want, store(), p);
    expect(v.ok).toBe(false);
    expect(!v.ok && v.why).toMatch(why);
  });

  it('a blocked page on a known ingredient site or the brand site is accepted, marked unchecked', () => {
    expect(checkListAnswer(answer(), want, store(), null)).toMatchObject({ ok: true, list: { checked: false } });
    const brand = answer({ source_url: 'https://www.maybelline.com/eye-makeup/mascara/lash-sensational' }, ['https://www.maybelline.com/eye-makeup/mascara/lash-sensational']);
    expect(checkListAnswer(brand, want, store(), null)).toMatchObject({ ok: true, list: { host: 'maybelline.com', checked: false } });
  });

  it('end to end: no list in the open databases, the AI finds one, the page confirms it, and it is cached', async () => {
    let aiCalls = 0;
    const fakeFetch = (async (url: string) => {
      if (url.includes('/cgi/search.pl')) return json({ products: [{ code: want.barcode, product_name: want.name, brands: 'Maybelline', ingredients_text: '' }] });
      if (url === 'https://api.openai.com/v1/responses') {
        aiCalls++;
        return json({ output: [
          { type: 'web_search_call', action: { sources: [{ url: 'https://incidecoder.com/products/maybelline-lash-sensational' }] } },
          { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer().json), annotations: [] }] },
        ] });
      }
      if (url.startsWith('https://incidecoder.com/')) return json(`<html><body>${MASCARA}</body></html>`);
      throw new Error(`unexpected ${url}`);
    }) as unknown as typeof fetch;
    const llm: LlmConfig = { provider: 'openai', model: 'test', apiKey: 'k' };
    const cache = answerCache(db, 'openai', 'test');
    const r = await findListOnline(want, { store: store(), llm, llmSearches: true, cache, fetchImpl: fakeFetch });
    expect(r.found).toMatchObject({ via: 'AI', host: 'incidecoder.com', checked: true });
    const again = await findListOnline(want, { store: store(), llm, llmSearches: true, cache, fetchImpl: fakeFetch });
    expect(again.found?.text).toBe(MASCARA);
    expect(aiCalls).toBe(1);
  });

  it('without AI it says so, and offline it says so', async () => {
    const empty = (async () => json({ products: [] })) as unknown as typeof fetch;
    expect((await findListOnline(want, { store: store(), llm: null, fetchImpl: empty })).tried.join(' ')).toMatch(/AI look-ups are off/);
    const offline = (async () => { throw new Error('Network request failed'); }) as unknown as typeof fetch;
    expect(await findListOnline(want, { store: store(), fetchImpl: offline })).toMatchObject({ found: null, offline: true });
  });
});
