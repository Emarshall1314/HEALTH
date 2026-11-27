import { testStoreData } from '../../../fixtures/testStore';
import { explainNutrition, explainProduct } from '../explain';
import { match } from '../match';
import { MemoryStore } from '../memoryStore';
import { nutritionScore } from '../nutrition';
import { parse } from '../parse';
import { scoreProduct } from '../scoreProduct';

const store = new MemoryStore(testStoreData);

describe('explain', () => {
  it('walks through the worked example', () => {
    const s = scoreProduct(match(parse('Water (Aqua), Glycerin, Cetearyl Alcohol, Fragrance (Parfum), Phenoxyethanol, BHA').items, store), store,
      { useType: 'leave-on', homeMarket: 'CA', today: '2026-11-27' });
    const lines = explainProduct(s);
    const by = Object.fromEntries(lines.map((l) => [l.label, l]));
    expect(by.Recognised.value).toBe('6 of 6 ingredients');
    expect(by['Weighted average'].value).toBe('81');
    expect(by.Ceiling.value).toBe('capped at 59');
    expect(by.Ceiling.detail).toContain('BHA: possible carcinogen (IARC 2B), suspected endocrine disruptor');
    expect(by.Score.value).toBe('59 (Caution)');
    expect(by.Confidence.value).toBe('76%');
    expect(by.Rules.value).toMatch(/^rubric \d/);
  });

  it('says plainly when nothing was recognised', () => {
    const s = scoreProduct(match(parse('Unobtainium').items, store), store, { useType: 'leave-on', homeMarket: 'CA', today: '2026-11-27' });
    expect(explainProduct(s).map((l) => l.label)).toEqual(['Recognised', 'Score']);
  });

  it('nutrition breakdown adds up to the grade', () => {
    const n = nutritionScore({ energy_kj: 1600, sugars: 35, saturated_fat: 1, salt: 0.9, protein: 7, fibre: 3 }, 'general');
    const lines = explainNutrition(n);
    const by = Object.fromEntries(lines.map((l) => [l.label, l]));
    expect(by['Points against'].value).toBe('+18');
    expect(by['Points for'].detail).toContain('Protein is not counted');
    expect(by.Total.value).toBe('18 points → D');
  });
});
