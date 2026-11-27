import { testStoreData } from '../../fixtures/testStore';
import { MemoryStore } from '../engine/memoryStore';
import { analyse, ingredientsLookUsable } from '../pipeline';

const store = new MemoryStore(testStoreData);

describe('pipeline', () => {
  it('gives foods two separate scores, never merged', () => {
    const a = analyse({
      ingredientsText: 'Sugar, palm oil, cocoa butter', useType: 'ingested', homeMarket: 'CA', today: '2026-11-27',
      nutriments: { energy_kj: 2252, sugars: 56.3, saturated_fat: 10.6, salt: 0.107, protein: 6.3 }, foodCategory: 'general',
    }, store);
    expect(a.ingredients.score).toBeGreaterThan(80);
    expect(a.nutrition?.grade).toBe('E');
  });

  it('no nutrition for cosmetics or when there is no panel', () => {
    expect(analyse({ ingredientsText: 'Water, Glycerin', useType: 'leave-on', homeMarket: 'CA' }, store).nutrition).toBeNull();
    expect(analyse({ ingredientsText: 'Sugar', useType: 'ingested', homeMarket: 'CA' }, store).nutrition).toBeNull();
  });

  it('flags junk database text as unusable', () => {
    expect(ingredientsLookUsable('Arekushisu 11 25.04.22', store)).toBe(false);
    expect(ingredientsLookUsable(null, store)).toBe(false);
    expect(ingredientsLookUsable('Water, Glycerin, Phenoxyethanol', store)).toBe(true);
  });
});
