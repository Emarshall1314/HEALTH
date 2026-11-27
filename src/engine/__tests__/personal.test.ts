import { testStoreData } from '../../../fixtures/testStore';
import { match } from '../match';
import { MemoryStore } from '../memoryStore';
import { parse } from '../parse';
import { scoreProduct, type PersonalPrefs } from '../scoreProduct';

const store = new MemoryStore(testStoreData);
const run = (text: string, prefs: PersonalPrefs, useType: 'leave-on' | 'ingested' = 'leave-on') =>
  scoreProduct(match(parse(text).items, store), store, { useType, homeMarket: 'CA', today: '2026-11-27' }, prefs);

describe('personal alerts: always shown, whatever the score', () => {
  it('a high-scoring product still alerts for an avoided ingredient', () => {
    const r = run('Water, Glycerin', { avoid: ['glycerin'] });
    expect(r.score).toBeGreaterThanOrEqual(80);
    expect(r.alerts).toEqual(['Glycerin is on your avoid list']);
  });

  it('tags cover groups: fragrance allergens', () => {
    expect(run('Water, Linalool', { avoid: ['tag:fragrance-allergen'] }).alerts).toEqual(['Linalool: fragrance allergens (eu-labelled) (on your avoid list)']);
  });

  it('sensitivities expand to tags: fragrance allergy catches undisclosed fragrance', () => {
    expect(run('Water, Fragrance', { sensitivities: ['fragrance-allergy'] }).alerts).toEqual(['Fragrance: fragrance and flavourings (undisclosed mixtures) (fragrance allergy)']);
  });

  it('pregnancy catches suspected hormone disruptors', () => {
    expect(run('Water, BHA', { sensitivities: ['pregnancy'] }).alerts[0]).toMatch(/^BHA: known or suspected hormone disruptors \(pregnancy\)/);
  });

  it('avoided words alert even when the ingredient is unknown to the database', () => {
    const r = run('Sugar, roasted peanut paste, salt', { avoid: ['text:peanut'] }, 'ingested');
    expect(r.unknowns).toContain('roasted peanut paste');
    expect(r.alerts).toEqual(['"peanut" is on your avoid list (roasted peanut paste)']);
  });

  it('no rules, no alerts', () => {
    expect(run('Water, BHA, Fragrance', {}).alerts).toEqual([]);
  });
});
