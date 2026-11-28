// SPEC.md "Worked example: a leave-on moisturizer" — must reproduce exactly.
import { testStoreData } from '../../../fixtures/testStore';
import { match } from '../match';
import { MemoryStore } from '../memoryStore';
import { parse } from '../parse';
import { scoreProduct } from '../scoreProduct';
import type { ScoringContext } from '../types';

const store = new MemoryStore(testStoreData);
const ctx: ScoringContext = { useType: 'leave-on', homeMarket: 'CA', today: '2026-11-27' };
const label = 'Ingredients: Water (Aqua), Glycerin, Cetearyl Alcohol, Fragrance (Parfum), Phenoxyethanol, BHA.';

describe('worked example: leave-on moisturizer', () => {
  const result = scoreProduct(match(parse(label).items, store), store, ctx);
  const leaves = result.items.filter((i) => !i.isParent);

  it('matches all six ingredients', () => {
    expect(leaves.map((l) => l.score?.ingredientId)).toEqual([
      'water', 'glycerin', 'cetearyl_alcohol', 'fragrance', 'phenoxyethanol', 'bha',
    ]);
    expect(result.matchedShare).toBe(1);
    expect(result.unknowns).toEqual([]);
  });

  it('scores each ingredient as in the spec table', () => {
    expect(leaves.map((l) => l.score!.score)).toEqual([100, 95, 85, 50, 90, 35]);
    expect(leaves.map((l) => l.score!.confidence)).toEqual([0.9, 0.9, 0.7, 0.3, 0.9, 0.7]);
  });

  it('uses 1/sqrt(i) weight shares (27/19/16/14/12/11%)', () => {
    expect(leaves.map((l) => Math.round(l.weight * 100))).toEqual([27, 19, 16, 14, 12, 11]);
  });

  it('weighted average 81, capped by BHA to 59 Caution, confidence 0.76', () => {
    expect(Math.round(result.weightedAverage!)).toBe(81);
    expect(result.score).toBe(59);
    expect(result.band).toBe('caution');
    expect(Math.round(result.confidence * 100) / 100).toBe(0.76);
    expect(result.incomplete).toBe(false);
  });

  it('leads with the cause', () => {
    expect(result.headline).toBe(
      'Capped by BHA: possible carcinogen (IARC 2B), suspected endocrine disruptor. Also: Parfum: undisclosed fragrance (the most common cause of cosmetic allergy).',
    );
  });

  it('BHA: Prop 65 cancer is shown but not double-counted with IARC 2B', () => {
    const bha = leaves[5].score!;
    const pens = bha.steps.filter((s) => s.kind === 'penalty');
    expect(pens.map((p) => [p.ruleId, p.value, p.counted])).toEqual([
      ['iarc_2b', -35, true],
      ['prop65_cancer', -20, false],
      ['ed_suspected', -15, true],
    ]);
    expect(pens.every((p) => p.source_url && p.as_of)).toBe(true);
  });

  it('fragrance is an unknown, not a concern', () => {
    expect(leaves[3].score!.concerns).toEqual([]);
    expect(result.topConcerns.map((c) => c.ingredient)).not.toContain('Fragrance');
  });
});
