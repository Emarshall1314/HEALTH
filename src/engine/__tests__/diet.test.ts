import { testStoreData } from '../../../fixtures/testStore';
import { dietFit, dietList } from '../diet';
import { match } from '../match';
import { MemoryStore } from '../memoryStore';
import type { Nutriments } from '../nutrition';
import { parse } from '../parse';
import { scoreProduct } from '../scoreProduct';
import { traitsFromName } from '../traits';
import type { Ingredient } from '../types';

const extra = (id: string, name: string, traits?: string[]): Ingredient => ({ id, canonical_name: name, category: 'food', domains: 'food', evidence_level: 'moderate', history_of_use: 'traditional', status: 'curated', origin: 'seed', ...(traits && { traits }) });
const store = new MemoryStore({ ...testStoreData, ingredients: [...testStoreData.ingredients,
  extra('oats', 'Oats'), extra('almonds', 'Almonds'), extra('dates', 'Dates', ['fruit']), extra('honey', 'Honey', ['honey', 'added-sugar', 'not-vegan']),
  extra('whey', 'Whey powder', ['dairy', 'not-vegan']), extra('gelatin', 'Gelatin'), extra('e471', 'Mono- and diglycerides of fatty acids'),
  extra('olive', 'Extra virgin olive oil', ['olive-oil']), extra('tomato', 'Tomatoes', ['vegetable']), extra('chickpeas', 'Chickpeas', ['legume']),
  extra('canola', 'Canola oil', ['seed-oil']), extra('maltodextrin', 'Maltodextrin'),
] });
const diet = (id: string) => dietList().find((d) => d.id === id)!;
const fit = (id: string, text: string, ctx: { nutriments?: Nutriments; novaGroup?: number } = {}) =>
  dietFit(diet(id), scoreProduct(match(parse(text).items, store), store, { useType: 'ingested', homeMarket: 'CA', today: '2026-11-28' }), ctx);

describe('traits from names', () => {
  it.each([
    ['whey protein isolate', ['dairy', 'upf-marker']], ['buckwheat flour', ['grain']], ['coconut milk', []], ['peanut butter', ['legume', 'peanut']],
    ['malted barley flour', ['gluten', 'grain']], ['maltodextrin', ['refined-starch', 'upf-marker']], ['gelatin', ['animal-tissue']], ['carmine', ['insect']],
  ])('%s', (name, expected) => expect(traitsFromName(name).sort()).toEqual([...expected].sort()));
});

describe('strict diets', () => {
  it('vegan: names the ingredient that breaks it', () => {
    const r = fit('vegan', 'Oats, honey, almonds');
    expect(r).toMatchObject({ verdict: 'doesnt', verdictLabel: "Doesn't fit" });
    expect(r.conflicts[0]).toEqual({ ingredient: 'Honey', why: 'honey/bee product' });
  });
  it('vegan: "may be animal-derived" is a check, not a fail', () => {
    expect(fit('vegan', 'Sugar, mono- and diglycerides of fatty acids')).toMatchObject({ verdict: 'check' });
  });
  it('vegetarian allows honey and dairy but not gelatin', () => {
    expect(fit('vegetarian', 'Oats, honey, whey powder').verdict).toBe('fits');
    expect(fit('vegetarian', 'Sugar, gelatin').verdict).toBe('doesnt');
  });
  it('gluten-free: oats need checking (cross-contamination); unknowns can\'t be confirmed', () => {
    expect(fit('gluten-free', 'Oats, almonds').verdict).toBe('check');
    expect(fit('gluten-free', 'Almonds, mystery powder').verdict).toBe('unknown');
  });
  it('paleo allows honey but not cane sugar or grains', () => {
    expect(fit('paleo', 'Almonds, dates, honey').verdict).toBe('fits');
    expect(fit('paleo', 'Almonds, sugar').verdict).toBe('doesnt');
    expect(fit('paleo', 'Oats, honey').verdict).toBe('doesnt');
  });
  it('whole-food plant-based: vegan first, then how processed it is', () => {
    expect(fit('wfpb', 'Tomatoes, chickpeas, extra virgin olive oil, salt')).toMatchObject({ verdict: 'fits' });
    const r = fit('wfpb', 'Sugar, maltodextrin, canola oil', { novaGroup: 4 });
    expect(['partly', 'poor']).toContain(r.verdict);
  });
});

describe('pattern diets', () => {
  it('keto uses net carbs from the nutrition panel', () => {
    expect(fit('keto', 'Almonds', { nutriments: { energy_kj: 2400, sugars: 4, saturated_fat: 4, salt: 0, protein: 21, carbs: 20, fibre: 12 } }).verdict).toBe('mostly');
    expect(fit('keto', 'Sugar, oats', { nutriments: { energy_kj: 1700, sugars: 30, saturated_fat: 1, salt: 0, protein: 8, carbs: 70, fibre: 6 } })).toMatchObject({ verdict: 'poor' });
  });
  it('says when the nutrition panel is missing', () => {
    expect(fit('keto', 'Almonds').reasons).toContain('No net carbs figure: add the nutrition panel for a full check');
  });
  it('Mediterranean likes olive oil, vegetables and legumes', () => {
    const r = fit('mediterranean', 'Tomatoes, chickpeas, extra virgin olive oil, salt', { nutriments: { energy_kj: 500, sugars: 3, saturated_fat: 1, salt: 0.8, protein: 5 } });
    expect(r.verdict).toBe('fits');
    expect(r.reasons.join(' ')).toMatch(/Mainly vegetables, legume/);
  });
  it('whole food: ultra-processing markers and NOVA 4 pull it down', () => {
    expect(fit('whole-food', 'Oats').verdict).toBe('fits');
    expect(fit('whole-food', 'Sugar, maltodextrin, canola oil, natural flavors', { novaGroup: 4 }).verdict).toBe('poor');
  });
  it('every diet in the list evaluates without errors', () => {
    for (const d of dietList()) expect(() => fit(d.id, 'Water, sugar, oats, whey powder, salt')).not.toThrow();
  });
});
