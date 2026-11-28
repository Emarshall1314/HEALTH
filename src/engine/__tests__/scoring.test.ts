import { testStoreData } from '../../../fixtures/testStore';
import { match } from '../match';
import { MemoryStore } from '../memoryStore';
import { parse } from '../parse';
import { defaultRubric, type Rubric } from '../rubric';
import { scoreIngredient } from '../scoreIngredient';
import { positionWeights, scoreProduct } from '../scoreProduct';
import type { ScoringContext, UseType } from '../types';

const store = new MemoryStore(testStoreData);
const ctx = (useType: UseType, homeMarket: ScoringContext['homeMarket'] = 'CA'): ScoringContext =>
  ({ useType, homeMarket, today: '2026-11-27' });
const ing = (id: string) => store.getIngredient(id)!;
const product = (text: string, c: ScoringContext, prefs = {}) =>
  scoreProduct(match(parse(text).items, store), store, c, prefs);

describe('scoreIngredient', () => {
  it('traditional + robust stays at 100 (bonus capped)', () => {
    expect(scoreIngredient(ing('water'), store, ctx('ingested')).score).toBe(100);
  });

  it('route rule: titanium dioxide IARC 2B (inhalation) does not hit a lotion', () => {
    const s = scoreIngredient(ing('titanium_dioxide'), store, ctx('leave-on'));
    // No cancer penalty (that listing is for inhaled dust); only the small "banned in EU food" deduction.
    expect(s.score).toBe(85 - 10);
    expect(s.concerns.map((c) => c.ruleId)).toEqual(['market_other_use']);
  });

  it('titanium dioxide in food: EU ban is a heavy downgrade (-40, high) for a Canadian user', () => {
    const s = scoreIngredient(ing('titanium_dioxide'), store, ctx('ingested'));
    expect(s.score).toBe(85 - 40 - 25); // EU ban, and an additive you wouldn't cook with
    expect(s.severity).toBe('high');
  });

  it('titanium dioxide in food for an EU user: home ban caps at 10, critical', () => {
    const s = scoreIngredient(ing('titanium_dioxide'), store, ctx('ingested', 'EU'));
    expect(s.score).toBe(10);
    expect(s.severity).toBe('critical');
  });

  it('ethanol: IARC 1 for drinking, not for skin', () => {
    expect(scoreIngredient(ing('ethanol'), store, ctx('ingested')).severity).toBe('critical');
    expect(scoreIngredient(ing('ethanol'), store, ctx('ingested')).score).toBe(15);
    const topical = scoreIngredient(ing('ethanol'), store, ctx('leave-on'));
    expect(topical.score).toBe(95);
    expect(topical.severity).toBe('none');
  });

  it('potassium bromate: IARC 2B plus banned elsewhere (penalties from different endpoints add)', () => {
    const s = scoreIngredient(ing('potassium_bromate'), store, ctx('ingested'));
    expect(s.severity).toBe('high');
    expect(s.score).toBe(0); // 85 - 35 (cancer) - 40 (banned elsewhere) - 25 (industrial additive)
  });

  it('MIT leave-on: strong sensitizer is high; EU leave-on ban adds -40', () => {
    const s = scoreIngredient(ing('mit'), store, ctx('leave-on'));
    expect(s.severity).toBe('high');
    expect(s.score).toBe(85 - 15 - 40);
  });

  it('MIT rinse-off: severity steps down one tier, allergen penalty not halved', () => {
    const s = scoreIngredient(ing('mit'), store, ctx('rinse-off'));
    expect(s.severity).toBe('moderate');
    // EU rinse-off status is "restricted", not banned: no ban penalty for this use; allergen 15, and 10 because
    // it is banned in leave-on products (a different use of the same skin route).
    expect(s.score).toBe(85 - 15 - 10);
  });

  it('rinse-off halves non-allergen topical penalties', () => {
    const leave = scoreIngredient(ing('phenoxyethanol'), store, ctx('leave-on'));
    const rinse = scoreIngredient(ing('phenoxyethanol'), store, ctx('rinse-off'));
    expect(leave.score).toBe(90);
    expect(rinse.score).toBe(92.5);
  });

  it('novel ingredient: base 70 and confidence capped low', () => {
    const s = scoreIngredient(ing('novel_peptide'), store, ctx('leave-on'));
    expect(s.score).toBe(70);
    expect(s.confidence).toBe(0.5);
  });

  it('provisional entries get confidence x0.8', () => {
    const prov = { ...ing('glycerin'), status: 'provisional' as const };
    expect(scoreIngredient(prov, store, ctx('leave-on')).confidence).toBeCloseTo(0.72);
  });

  it('Red No. 3 for a US user: a scheduled ban counts as a ban before its date', () => {
    const s = scoreIngredient(ing('red3'), store, ctx('ingested', 'US'));
    expect(s.score).toBe(10);
    expect(s.severity).toBe('critical');
    expect(s.steps.find((x) => x.kind === 'cap')?.reason).toContain('from 2027-01-15');
  });

  it('Red No. 3 for a Canadian user: US phase-out is a heavy downgrade, same as a ban, and it is a synthetic dye', () => {
    const s = scoreIngredient(ing('red3'), store, ctx('ingested'));
    expect(s.score).toBe(85 - 40 - 35);
    expect(s.severity).toBe('high');
  });

  it('every step has a reason; every penalty has a source and date', () => {
    for (const id of ['bha', 'mit', 'potassium_bromate', 'titanium_dioxide']) {
      const s = scoreIngredient(ing(id), store, ctx('ingested'));
      for (const step of s.steps) {
        expect(step.reason).toBeTruthy();
        // Hazard flags and bans cite a source; the rubric's own food-quality rules are documented in rubric.json.
        if ((step.kind === 'penalty' || step.kind === 'cap') && !step.ruleId?.startsWith('quality:')) {
          expect(step.source_url).toMatch(/^https:\/\//);
          expect(step.as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
      }
    }
  });
});

describe('scoreProduct', () => {
  it('position weights sum to 1 and decrease', () => {
    const w = positionWeights(6);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect([...w].sort((a, b) => b - a)).toEqual(w);
  });

  it('sub-ingredients split their parent weight; parent is not scored', () => {
    const r = product('chocolate (sugar, cocoa butter), salt', ctx('ingested'));
    const [parent, sugar, butter, salt] = r.items;
    expect(parent.isParent).toBe(true);
    expect(parent.score).toBeUndefined();
    expect(sugar.weight + butter.weight).toBeCloseTo(positionWeights(2)[0]);
    expect(salt.weight).toBeCloseTo(positionWeights(2)[1]);
  });

  it('a matched parent never hides a flagged sub-ingredient (bromate in enriched flour)', () => {
    const r = product('Wheat flour (flour, niacin, potassium bromate), water, salt', ctx('ingested'));
    expect(r.items.find((i) => i.score?.ingredientId === 'potassium_bromate')).toBeDefined();
    expect(r.score).toBe(49);
  });

  it('a critical flag caps at 39 (ethanol in a drink)', () => {
    const r = product('Water, ethanol, sugar, natural flavors.', ctx('ingested'));
    expect(r.score).toBe(39);
    expect(r.cap?.ingredient).toBe('Ethanol');
    expect(r.band).toBe('avoid');
  });

  it('a high flag caps at 49 (MIT in a leave-on lotion)', () => {
    const r = product('Water, Glycerin, Methylisothiazolinone', ctx('leave-on'));
    expect(r.score).toBe(49);
  });

  it('rinse-off moves MIT down to moderate: cap 59', () => {
    const r = product('Water, Glycerin, Methylisothiazolinone', ctx('rinse-off'));
    expect(r.score).toBe(59);
  });

  it('banned elsewhere caps the product at 49 (titanium dioxide in food)', () => {
    const r = product('Sugar, titanium dioxide', ctx('ingested'));
    expect(r.score).toBe(40); // already below both ceilings once the ingredient scores are in
    expect(r.headline).toBe("Why it's low: Titanium dioxide: banned in EU; Sugar: sugar is the main ingredient.");
  });

  it('a ban elsewhere does not step down for rinse-off', () => {
    const r = product('Water, Methylisothiazolinone', ctx('rinse-off'));
    // EU bans MIT in leave-on only, so rinse-off is not covered: allergen steps down to moderate
    expect(r.score).toBe(59);
    const s = scoreIngredient(ing('titanium_dioxide'), store, { ...ctx('ingested') });
    expect(s.severity).toBe('high');
  });

  it('banned-elsewhere notes always show, with the use named', () => {
    const r = product('Water, Sodium Laureth Sulfate, Methylisothiazolinone', ctx('rinse-off'));
    const note = r.bannedElsewhere.find((n) => n.market === 'EU' && n.status === 'banned');
    expect(note?.coversThisUse).toBe(false);
    expect(note?.text).toBe(
      'Methylisothiazolinone: Banned in the EU for leave-on products; allowed with limits for rinse-off products. Allowed where you are.',
    );
  });

  it('phase-outs elsewhere show as a note with the date', () => {
    const r = product('Sugar, Red 3', ctx('ingested'));
    const note = r.bannedElsewhere.find((n) => n.status === 'phasing out');
    expect(note?.text).toBe('Red No. 3: Being phased out in the US for food by 2027-01-15. Allowed where you are.');
  });

  it('a ban where you live is a critical flag, not a note', () => {
    const r = product('Sugar, Red 3', ctx('ingested', 'US'));
    expect(r.bannedElsewhere.find((n) => n.market === 'US')).toBeUndefined();
    expect(r.score).toBeLessThanOrEqual(39);
    expect(r.headline).toMatch(/banned in the US for food/);
  });

  it('titanium dioxide note reads "allowed where you are" for a US user', () => {
    const r = product('Sugar, titanium dioxide', ctx('ingested', 'US'));
    expect(r.bannedElsewhere[0].text).toBe('Titanium dioxide: Banned in the EU for food. Allowed where you are.');
  });

  it('under 80% matched: incomplete, confidence scaled down', () => {
    const r = product('Unobtainium, Glycerin, Mysterium, Fakeium', ctx('leave-on'));
    expect(r.incomplete).toBe(true);
    expect(r.unknowns).toEqual(['unobtainium', 'mysterium', 'fakeium']);
    expect(r.confidence).toBeCloseTo(0.9 * r.matchedShare);
    expect(r.headline).toMatch(/^Incomplete/);
  });

  it('nothing matched: no score, not "safe"', () => {
    const r = product('Unobtainium', ctx('leave-on'));
    expect(r.score).toBeNull();
    expect(r.band).toBeNull();
    expect(r.confidence).toBe(0);
  });

  it('avoid list always alerts, whatever the score', () => {
    const r = product('Water, Glycerin', ctx('leave-on'), { avoid: ['glycerin'] });
    expect(r.score).toBe(98);
    expect(r.alerts).toEqual(['Glycerin is on your avoid list']);
  });

  it('changing the rubric changes the score (numbers come from rubric.json)', () => {
    const tweaked: Rubric = { ...defaultRubric, severity_caps: { ...defaultRubric.severity_caps, moderate: 55 } };
    const r = scoreProduct(match(parse('Water, BHA').items, store), store, ctx('leave-on'), {}, tweaked);
    expect(r.score).toBe(55);
  });
});
