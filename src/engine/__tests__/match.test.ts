import { testStoreData } from '../../../fixtures/testStore';
import { match, trigramSimilarity } from '../match';
import { defaultRubric } from '../rubric';
import { MemoryStore } from '../memoryStore';
import { parse } from '../parse';

const store = new MemoryStore(testStoreData);
const run = (t: string) => match(parse(t).items, store);

describe('match', () => {
  it('exact synonym, INCI and other-language names', () => {
    const r = run('Aqua, Glycerine, Butylated Hydroxyanisole');
    expect(r.map((m) => [m.ingredient?.id, m.method])).toEqual([
      ['water', 'exact'], ['glycerin', 'exact'], ['bha', 'exact'],
    ]);
  });

  it('INCI slash forms', () => {
    expect(run('Aqua/Water/Eau')[0].ingredient?.id).toBe('water');
  });

  it('E-number pattern', () => {
    const r = run('E330, E 322, E-171');
    expect(r.map((m) => [m.ingredient?.id, m.method])).toEqual([
      ['citric_acid', 'e-number'], ['soy_lecithin', 'e-number'], ['titanium_dioxide', 'e-number'],
    ]);
  });

  it('CI pattern', () => {
    expect(run('CI77891')[0]).toMatchObject({ method: 'ci-number', ingredient: { id: 'titanium_dioxide' } });
  });

  it('CAS pattern', () => {
    expect(run('Some name 122-99-6')[0]).toMatchObject({ method: 'cas', ingredient: { id: 'phenoxyethanol' } });
  });

  it('fixes spelling and OCR slips automatically, and says what it matched as', () => {
    const r = run('Methylisothiazolinon, Phenoxyethan0l, Glycerinn, Cetearyl Alchohol, Cetearyl Alcoho1');
    expect(r.map((m) => [m.ingredient?.id, m.method])).toEqual([
      ['mit', 'corrected'], ['phenoxyethanol', 'corrected'], ['glycerin', 'corrected'], ['cetearyl_alcohol', 'corrected'], ['cetearyl_alcohol', 'corrected'],
    ]);
    expect(r[1].matchedAs).toBe('phenoxyethanol');
  });

  it('form words are dropped: instant oats is oats', () => {
    const store2 = new MemoryStore({ ...testStoreData, ingredients: [...testStoreData.ingredients,
      { id: 'oats', canonical_name: 'Oats', category: 'whole food', domains: 'food', evidence_level: 'robust', history_of_use: 'traditional', status: 'curated', origin: 'seed' }] });
    const r = match(parse('Instant oats, quick-cooking rolled oats, organic stone-ground whole grain oats, Steel-cut Oats').items, store2);
    expect(r.map((m) => [m.ingredient?.id, m.method])).toEqual([['oats', 'variant'], ['oats', 'variant'], ['oats', 'variant'], ['oats', 'variant']]);
  });

  it('a finished product is not turned into its raw ingredient', () => {
    const store2 = new MemoryStore({ ...testStoreData, ingredients: [...testStoreData.ingredients,
      { id: 'oats', canonical_name: 'Oats', category: 'whole food', domains: 'food', evidence_level: 'robust', history_of_use: 'traditional', status: 'curated', origin: 'seed' },
      { id: 'oatmeal', canonical_name: 'Oatmeal', category: 'cereal', domains: 'food', evidence_level: 'moderate', history_of_use: 'traditional', status: 'curated', origin: 'seed' }] });
    const r = match(parse('Oatmeal, plain oatmeal, instant oatmeal, instant oats, oatmeal cookies').items, store2);
    expect(r.map((m) => [m.item.name, m.ingredient?.id ?? `maybe ${m.uncertain?.candidate.id}`])).toEqual([
      ['oatmeal', 'oatmeal'],          // its own entry, not oats
      ['plain oatmeal', 'oatmeal'],    // "plain" changes nothing
      ['instant oatmeal', 'maybe oatmeal'], // a different product: asked, not assumed
      ['instant oats', 'oats'],        // a raw ingredient: still oats
      ['oatmeal cookies', 'maybe undefined'], // never "oatmeal"
    ]);
  });

  it('does not "correct" a real but unknown chemical into a different one', () => {
    const store2 = new MemoryStore({ ...testStoreData, ingredients: [...testStoreData.ingredients,
      { id: 'sorbitol', canonical_name: 'Sorbitol', category: 'humectant', domains: 'both', evidence_level: 'robust', history_of_use: 'long_commercial', status: 'curated', origin: 'seed' }] });
    const [m] = match(parse('Sorbitan').items, store2);
    expect(m.ingredient).toBeUndefined();
  });

  it('leading descriptive words become a suggestion, not an automatic match', () => {
    const [m] = run('Belgian dark cocoa butter');
    expect(m.ingredient).toBeUndefined();
    expect(m.uncertain?.candidate.id).toBe('cocoa_butter');
  });

  it('undisclosed mixtures match their own entry', () => {
    expect(run('Parfum/Fragrance, Natural Flavours').map((m) => m.ingredient?.id)).toEqual(['fragrance', 'natural_flavors']);
  });

  it('unknowns stay unknown', () => {
    expect(run('Unobtainium')[0].ingredient).toBeUndefined();
  });

  it('children are matched too', () => {
    const [choc] = run('chocolate (sugar, cocoa butter)');
    expect(choc.ingredient).toBeUndefined();
    expect(choc.children.map((c) => c.ingredient?.id)).toEqual(['sugar', 'cocoa_butter']);
  });

  it('plural and preparation-word variants match as tier 1, with "matched as"', () => {
    const r = run('Cane sugars, Roasted salt, Eau/Aqua/Water');
    expect(r.map((m) => [m.ingredient?.id, m.method, m.matchedAs])).toEqual([
      ['sugar', 'variant', 'cane sugar'], ['salt', 'variant', 'salt'], ['water', 'variant', 'eau'],
    ]);
  });

  it('never fuzzy-matches across different numbers (PEG-40 vs PEG-60)', () => {
    const numbered = new MemoryStore({ ...testStoreData, ingredients: [...testStoreData.ingredients,
      { id: 'peg60', canonical_name: 'PEG-60 hydrogenated castor oil', category: 'emulsifier', domains: 'topical', evidence_level: 'limited', history_of_use: 'long_commercial', status: 'curated', origin: 'seed' }] });
    const [m] = match(parse('PEG-40 Hydrogenated Castor Oil').items, numbered);
    expect(m.ingredient).toBeUndefined();
    expect(m.uncertain?.candidate.id).toBe('peg60');
  });

  it('trigram similarity behaves like pg_trgm', () => {
    expect(trigramSimilarity('glycerin', 'glycerin')).toBe(1);
    expect(trigramSimilarity('abc', 'xyz')).toBe(0);
  });
});

describe('spelling budget', () => {
  it('a long list of OCR junk stays fast; real typos earlier in the list are still fixed', () => {
    const store = new MemoryStore(testStoreData);
    const junk = Array.from({ length: 300 }, (_, i) => `xqzv${'abcdefghij'[i % 10]}wort`).join(', ');
    const t = Date.now();
    const r = match(parse(`Glycerinn, ${junk}`).items, store);
    expect(Date.now() - t).toBeLessThan(1500);
    expect(r[0].ingredient?.id).toBeDefined();
  });
  it('an older rubric without the budget still corrects spelling', () => {
    const store = new MemoryStore(testStoreData);
    const old = { ...defaultRubric, matching: { ...defaultRubric.matching, spell_budget_per_list: undefined as unknown as number } };
    expect(match(parse('Glycerinn').items, store, old)[0].ingredient).toBeDefined();
  });
});

describe('missing commas in crowd-entered lists', () => {
  const store = new MemoryStore(testStoreData);
  it('never cuts a name into a known part and an unknown non-salt part', () => {
    expect(match(parse('organic cane sugar syrup').items, store)).toHaveLength(1);
  });
});
