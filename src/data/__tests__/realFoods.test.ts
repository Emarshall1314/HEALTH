// Sanity checks against the real shipped database: does the score match common sense?
import { ingredientStore, migrate } from '../db';
import { analyse } from '../../pipeline';
import { seedCopy } from '../../test-utils/fakeExpoDb';

const SNACK_CAKE = 'Ingredients: Sugar, enriched bleached wheat flour (wheat flour, niacin, reduced iron, thiamine mononitrate, riboflavin, folic acid), high fructose corn syrup, palm oil, partially hydrogenated soybean oil, water, dextrose, corn syrup solids, cocoa processed with alkali, whole eggs, modified corn starch. Contains 2% or less of: soy lecithin, mono- and diglycerides, sodium acid pyrophosphate, baking soda, salt, whey, nonfat milk, sodium stearoyl lactylate, polysorbate 60, artificial flavours, caramel colour, Red 40, Yellow 5, sorbic acid and TBHQ (preservatives).';

describe('real foods, real database', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const score = (text: string) => analyse({ ingredientsText: text, useType: 'ingested', homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;

  it('a frosted snack cake (sugar first, four sugars, trans fat, dyes) is Avoid', () => {
    const s = score(SNACK_CAKE);
    expect(s.band).toBe('avoid');
    expect(s.score).toBeLessThanOrEqual(39);
    expect(s.headline).toMatch(/trans fat/);
    expect(s.headline).toMatch(/sugar is the main ingredient/);
    expect(s.headline).toMatch(/different added sugars/);
    expect(s.headline).toMatch(/ingredients you wouldn't find in a kitchen/);
    expect(s.items.filter((i) => !i.isParent).length).toBeGreaterThan(25); // the "2% or less" part is included
  });

  it.each(['Oats', 'Rolled oats', 'Instant oats', '100% whole grain rolled oats', 'Steel-cut oats'])('%s is Great', (t) => {
    const s = score(t);
    expect(s.band).toBe('great');
  });

  it('oatmeal is matched as oatmeal (its own entry), never silently as oats', () => {
    const plain = score('Plain oatmeal').items[0];
    expect(plain.score?.ingredientId).toBe('oatmeal');
    const instant = score('Instant oatmeal').items[0];
    expect(instant.score).toBeUndefined();
    expect(instant.match.uncertain?.candidate.id).toBe('oatmeal');
  });

  it("kitchen ingredients beat ones you've never heard of, even harmless ones", () => {
    const home = score('Tomatoes, olive oil, onions, garlic, salt, basil, black pepper');
    const factory = score('Tomato paste, water, modified corn starch, soybean oil, salt, dehydrated onion, maltodextrin, xanthan gum, citric acid, potassium sorbate, natural flavours, garlic powder');
    expect(home.band).toBe('great');
    expect(home.kitchen?.unfamiliar).toEqual([]);
    expect(factory.score!).toBeLessThanOrEqual(59);
    expect(home.score! - factory.score!).toBeGreaterThanOrEqual(35);
    expect(factory.kitchen?.unfamiliar.length).toBeGreaterThanOrEqual(5);
  });

  it('a couple of unfamiliar ingredients means Good at best, not Great', () => {
    const s = score('Chickpeas, tahini, olive oil, lemon juice, garlic, salt, citric acid, potassium sorbate');
    expect(s.score!).toBeLessThanOrEqual(79);
    expect(s.score!).toBeGreaterThanOrEqual(60);
  });

  it('enriched flour vitamins are neutral, not "unfamiliar"', () => {
    const s = score('Enriched wheat flour (wheat flour, niacin, reduced iron, thiamine mononitrate, riboflavin, folic acid), water, yeast, salt');
    expect(s.kitchen?.unfamiliar).toEqual([]);
    expect(s.kitchen?.nutrients.length).toBe(5);
  });

  it('sugar-sweetened cereal sits between them', () => {
    const s = score('Whole grain oats, sugar, corn starch, honey, brown sugar syrup, salt, tripotassium phosphate, canola oil, natural almond flavor');
    expect(['good', 'caution']).toContain(s.band);
  });
});
