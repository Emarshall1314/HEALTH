// Sanity checks against the real shipped database: does the score match common sense?
import { ingredientStore, migrate } from '../db';
import { analyse } from '../../pipeline';
import { dietFit, dietList } from '../../engine/diet';
import { defaultRubric } from '../../engine/rubric';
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

describe('FDA delisted colour additives are not ingredient bans', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const us = (id: string) => db.getAllSync<{ use: string; reason: string }>("SELECT use, reason FROM market_status WHERE ingredient_id = ? AND market = 'US' AND status = 'banned'", id);

  it.each([['corn-starch'], ['e551'], ['e572'], ['e559'], ['ci-14700'], ['ci-60725']])('%s is not banned in the US', (id) => {
    expect(us(id)).toEqual([]);
  });
  it('a delisted certified dye still is (FD&C Red No. 2 / amaranth)', () => {
    expect(us('e123').map((r) => r.reason)).toContain('FD&C Red No. 2: delisted as a colour additive, formerly subject to certification');
  });
  it('cornstarch in a powder gets no ban note', () => {
    const r = analyse({ ingredientsText: 'Corn starch, talc-free mica, magnesium stearate, silica', useType: 'leave-on', homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;
    expect(r.bannedElsewhere.filter((n) => n.market === 'US')).toEqual([]);
  });
});

describe('fortified cereal (vitamins and minerals added)', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const CEREAL = 'Whole wheat, sugar, invert sugar syrup, barley malt extract, salt, molasses, nicotinic acid, iron, pantothenic acid, folic acid, vitamin B6, riboflavin from Bacillus subtilis';
  const s = () => analyse({ ingredientsText: CEREAL, useType: 'ingested', homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;

  it('the six added nutrients are counted apart from the six ingredients', () => {
    expect(s().kitchen).toMatchObject({ kitchen: ['whole wheat', 'sugar', 'barley malt extract', 'salt', 'molasses'], unfamiliar: ['invert sugar syrup'] });
    expect(s().kitchen!.nutrients).toHaveLength(6);
  });
  it('riboflavin added as a vitamin is not an ultra-processing marker (although it is also E101, a colour)', () => {
    const fit = dietFit(dietList(defaultRubric).find((d) => d.id === 'whole-food')!, s(), { nutriments: null, novaGroup: 4 }, defaultRubric);
    expect(fit.conflicts.map((c) => c.ingredient)).not.toContain('Riboflavin from Bacillus subtilis');
    expect(fit.reasons.join(' ')).not.toMatch(/12 ingredients/);
  });
});

describe('a Dove-style bar soap from the open database (crowd-entered list)', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const TEXT = 'Sodium Lauroyl Isethionate, Stearic Acid, Lauric Acid, Sodium Oleate, Water, Sodium Isethionate, Sodium Stearate, Cocamidopropyl Betaine, Glycerin, Sodium Laurate, Tetrasodium Etidronate Tetrasodium EDTA, Sodium Chloride, ou Titanium Dioxide';
  const s = () => analyse({ ingredientsText: TEXT, useType: 'rinse-off', homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;
  const names = () => s().items.filter((i) => !i.isParent).map((i) => i.score?.name ?? `?${i.name}`);

  it('stearic and lauric acid are themselves, not E570 "fatty acids"', () => {
    expect(names()).toEqual(expect.arrayContaining(['Stearic Acid', 'Lauric Acid']));
    expect(names()).not.toContain('Fatty acids');
  });
  it('a missing comma between two known ingredients is split', () => {
    expect(names()).toEqual(expect.arrayContaining(['Tetrasodium Etidronate', 'Tetrasodium EDTA']));
    expect(names().some((n) => /etidronate tetrasodium/i.test(n))).toBe(false);
  });
  it('a stray "ou" (French "or") is not an ingredient', () => {
    expect(names().some((n) => /^\?ou$/i.test(n))).toBe(false);
  });
});

describe('personal care is judged on more than hazard listings', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const score = (t: string, useType: 'leave-on' | 'rinse-off') => analyse({ ingredientsText: t, useType, homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;
  const ANTIPERSPIRANT = 'Aqua, Aluminum Chlorohydrate, Isoceteth-20, Paraffinum Liquidum, Butylene Glycol, Glyceryl Isostearate, Laureth-7 Citrate, Palmitamidopropyltrimonium Chloride, Propylene Glycol, PEG-150 Distearate, Parfum, Linalool, Citronellol, Benzyl Alcohol, Limonene, Alpha-Isomethyl Ionone';

  it('an antiperspirant with five fragrance allergens, PEGs, mineral oil and a Canadian restriction is Caution at best', () => {
    const s = score(ANTIPERSPIRANT, 'leave-on');
    expect(s.score).toBeLessThanOrEqual(59);
    expect(s.cosmetic!.allergens).toHaveLength(5);
    expect(s.cosmetic!.classed).toEqual(expect.arrayContaining(['Isoceteth-20', 'Paraffinum Liquidum', 'PEG-150 Distearate']));
    expect(s.cosmetic!.homeRestricted).toEqual(['Aluminum Chlorohydrate']);
    expect(s.headline).toMatch(/5 fragrance allergens/);
  });
  it('shows pack (INCI) names: propylene glycol, parfum', () => {
    const names = score(ANTIPERSPIRANT, 'leave-on').items.map((i) => i.score?.name);
    expect(names).toEqual(expect.arrayContaining(['Propylene Glycol', 'Parfum']));
  });
  it('a simple shea butter cream stays Great', () => {
    expect(score('Aqua, Butyrospermum Parkii Butter, Glycerin, Cetearyl Alcohol, Tocopherol', 'leave-on').band).toBe('great');
  });
  it('a formaldehyde releaser caps a shampoo at Caution', () => {
    const s = score('Aqua, Sodium Laureth Sulfate, Cocamidopropyl Betaine, Sodium Chloride, DMDM Hydantoin, Citric Acid', 'rinse-off');
    expect(s.score).toBeLessThanOrEqual(59);
    expect(s.headline).toMatch(/releases formaldehyde/);
  });
  it('citric acid as a pH adjuster at the end does not trigger the "restricted where you live" ceiling', () => {
    const s = score('Water, Saponified Coconut Oil, Saponified Olive Oil, Glycerin, Citric Acid, Tocopherol', 'rinse-off');
    expect(s.cosmetic!.homeRestricted).toEqual([]);
    expect(s.band).toBe('great');
  });
});

describe('Dove Sensitive Skin bar, Canada (0011111018808), exactly as in Open Beauty Facts', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const TEXT = 'SODIUM LAUROYL ISETHIONATE, STEARIC ACID, LAURIC ACID, SODIUM OLEATE, WATER (EAU), SODIUM ISETHIONATE, SODIUM STEARATE, COCAMIDOPROPYL BETAINE, GLYCERIN, SODIUM LAURATE, TETRASODIUM ETIDRONATE TETRASODIUM EDTA, SODIUM CHLORIDE, KAOLIN OR (OU) TITANIUM DIOXIDE.';
  it('every ingredient is recognised, both alternatives included, no "ou"', () => {
    const s = analyse({ ingredientsText: TEXT, useType: 'rinse-off', homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;
    expect(s.unknowns).toEqual([]);
    expect(s.items.filter((i) => !i.isParent).map((i) => i.score?.name)).toEqual(expect.arrayContaining(['Tetrasodium Etidronate', 'Tetrasodium EDTA', 'Kaolin', 'Titanium Dioxide']));
    expect(s.band).toBe('great');
  });
  it('"soybean or canola oil" means the oils', () => {
    const s = analyse({ ingredientsText: 'Flour, soybean or canola oil, salt', useType: 'ingested', homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;
    const names = s.items.filter((i) => !i.isParent).map((i) => (i.score?.name ?? '').toLowerCase());
    expect(names.some((n) => /soy.*oil/.test(n))).toBe(true);
  });
});

describe('banned for another use', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const s = (t: string, useType: 'ingested' | 'leave-on' | 'rinse-off') => analyse({ ingredientsText: t, useType, homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;
  it('titanium dioxide (banned in EU food) costs a soap a few points, and the headline says why', () => {
    const withTi = s('Sodium Lauroyl Isethionate, Stearic Acid, Water, Glycerin, Sodium Chloride, Titanium Dioxide', 'rinse-off');
    const without = s('Sodium Lauroyl Isethionate, Stearic Acid, Water, Glycerin, Sodium Chloride', 'rinse-off');
    expect(withTi.cosmetic!.bannedOtherUse).toEqual(['Titanium Dioxide']);
    expect(without.score! - withTi.score!).toBeGreaterThanOrEqual(3);
    expect(withTi.headline).toMatch(/^Banned for another use: Titanium Dioxide/);
  });
  it('a leave-on ban counts against a rinse-off product', () => {
    expect(s('Water, Sodium Laureth Sulfate, Methylisothiazolinone', 'rinse-off').cosmetic!.bannedOtherUse).toEqual(['Methylisothiazolinone']);
  });
  it('a cosmetics ban does not count against food (iodine in iodised salt)', () => {
    const r = s('Salt, potassium iodide', 'ingested');
    expect(r.items.flatMap((i) => i.score?.concerns ?? []).some((c) => c.ruleId === 'market_other_use')).toBe(false);
  });
});

describe('words cut off at the edge of the photo', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  it.each([['bcerin', 'Glycerol'], ['tonellol', 'Citronellol'], ['ger tonellol', 'Citronellol']])('"%s" is offered as %s, to confirm', (t, want) => {
    const s = analyse({ ingredientsText: t, useType: 'leave-on', homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;
    expect(s.uncertain[0]?.candidate).toMatch(new RegExp(want, 'i'));
    expect(s.items[0].score).toBeUndefined(); // a suggestion, never a silent match
  });
});

describe('several problems stack (foods)', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const score = (t: string) => analyse({ ingredientsText: t, useType: 'ingested', homeMarket: 'CA', today: '2026-11-28' }, ingredientStore(db)).ingredients;
  const TWINKIE = 'Sugar, enriched wheat flour (wheat flour, niacin, reduced iron, thiamine mononitrate, riboflavin, folic acid), water, glucose-fructose, vegetable oil shortening (soybean, canola and/or palm oil), dextrose, whole eggs, modified corn starch, corn syrup, tetrasodium diphosphate, baking soda, monocalcium phosphate, whey, soy protein isolate, sodium caseinate, salt, mono- and diglycerides of fatty acids, polyoxyethylene sorbitan monostearate, corn dextrose, lecithin, hydroxylated, soy flour, corn starch, cellulose gum, sodium stearoyl-2-lactylate, artificial flavouring, sorbic acid, tartrazine, allura red';

  it('a Twinkie-style cake (sugar first, many sugars, 15+ industrial ingredients, dyes) is firmly Avoid', () => {
    const s = score(TWINKIE);
    expect(s.score).toBeLessThanOrEqual(29);
    expect(s.cap?.stacked).toBeGreaterThanOrEqual(3);
    expect(s.headline).toMatch(/problems together/);
    expect(s.headline).toMatch(/synthetic food dyes/);
  });
  it.each([['Rolled oats', 'great'], ['Tomatoes, olive oil, onions, garlic, basil, salt, black pepper', 'great'], ['Whole wheat flour, water, yeast, salt', 'great'], ['Rolled oats, honey, almonds, sunflower oil, brown sugar, salt', 'great']])('%s stays %s', (t, band) => {
    expect(score(t).band).toBe(band);
  });
});

describe('commas the reader dropped, real database', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const leafNames = (text: string) => {
    const a = analyse({ ingredientsText: text, useType: 'ingested', homeMarket: 'CA', today: '2026-11-30' }, ingredientStore(db));
    const leaves = (ms: typeof a.matches): typeof a.matches => ms.flatMap((m) => (m.children.length ? leaves(m.children) : [m]));
    return leaves(a.matches).map((m) => m.item.name);
  };

  it('splits known ingredients run together, at the top level and inside brackets', () => {
    expect(leafNames('Ingredients: pork salt dextrose, water')).toEqual(['pork', 'salt', 'dextrose', 'water']);
    expect(leafNames('Ingredients: tea (water, citric acid natural flavors)')).toEqual(['water', 'citric acid', 'natural flavors']);
  });

  it('label words run into the list ("contains:", "/ingredients") split it and are dropped', () => {
    expect(leafNames('Ingredients: lime oil, sodium benzoate, sodium bisulfite contains: sulfites')).toEqual(['lime oil', 'sodium benzoate', 'sodium bisulfite', 'sulfites']);
    expect(leafNames('Ingredients: water, contains or olive oil, onions')).toEqual(['water', 'olive oil', 'onions']);
  });

  it('an INCI list whose dots the reader dropped is split, brackets staying with their name', () => {
    expect(leafNames('Ingredients: aqua (water) sodium laureth sulfate glycerin cocamidopropyl betaine parfum (fragrance) sodium chloride'))
      .toEqual(['water', 'sodium laureth sulfate', 'glycerin', 'cocamidopropyl betaine', 'parfum', 'sodium chloride']);
  });

  it('a misread word in a long run is left as one unknown piece; glue words are dropped', () => {
    expect(leafNames('Ingredients: aqua sodium laureth sulfate g din cocamidopropyl betaine sodium chloride'))
      .toEqual(['aqua', 'sodium laureth sulfate', 'g din', 'cocamidopropyl betaine', 'sodium chloride']);
    expect(leafNames('Ingredients: calcium propionate and sodium propionate, salt')).toEqual(['calcium propionate', 'sodium propionate', 'salt']);
  });

  it('never cuts a real name into one-word pieces', () => {
    for (const t of ['cherry juice concentrate', 'corn masa flour', 'brown sugar syrup', 'sodium aluminum sulfate', 'beef bone extract', 'soybean and/or cottonseed oil']) {
      expect(leafNames(`Ingredients: ${t}, water`).some((n) => !n.includes(' ') && n !== 'water' && t.includes(' ' + n + ' '))).toBe(false);
    }
  });
});

describe('Halls lozenges (Health Canada natural health product), real database', () => {
  const db = seedCopy();
  beforeAll(async () => { await migrate(db); });
  const run = (text: string) => analyse({ ingredientsText: text, useType: 'ingested', homeMarket: 'CA', today: '2026-11-30' }, ingredientStore(db)).matches
    .map((m) => [m.item.name, m.ingredient?.canonical_name ?? null]);

  it('every ingredient is recognised, the colours by their FD&C / AD&C names, nothing invented from the caution', () => {
    const en = run('MEDICINAL INGREDIENT: MENTHOL 2.0 mg/LOZENGE. NON-MEDICINAL INGREDIENTS (ALPHABETICAL): FD&C BLUE NO. 1, FD&C RED NO. 40, FD&C YELLOW NO. 5, FLAVOURS (CARAMEL, HONEY, MINT, VANILLA), GLUCOSE SYRUP, HONEY, MEDIUM CHAIN TRIGLYCERIDES, SOY LECITHIN, SUGAR. CONTAINS: SOY. CAUTION: IF SYMPTOMS ARE SEVERE, WORSEN, OR PERSIST, CONSULT A DOCTOR.');
    expect(en.filter(([, c]) => !c)).toEqual([]);
    expect(Object.fromEntries(en)).toMatchObject({ 'fd&c blue no. 1': 'Brilliant blue FCF', 'fd&c red no. 40': 'Allura red', 'fd&c yellow no. 5': 'Tartrazine', 'medium chain triglycerides': 'MCT oil' });
    const fr = run('INGRÉDIENT MÉDICINAL : 2,0 mg DE MENTHOL/PASTILLE. INGRÉDIENTS NON MÉDICINAUX : AD&C BLEU Nº 1, AD&C ROUGE Nº 40, AD&C JAUNE Nº 5, SIROP DE GLUCOSE, MIEL, TRIGLYCÉRIDES À CHAÎNE MOYENNE, LÉCITHINE DE SOJA, SUCRE.');
    expect(fr.filter(([, c]) => !c)).toEqual([]);
    expect(Object.fromEntries(fr)).toMatchObject({ 'ad&c bleu nº 1': 'Brilliant blue FCF', 'triglycerides a chaine moyenne': 'MCT oil' });
  });

  it('label words are not ingredients in the database', () => {
    for (const w of ['caution', 'contains', 'directions', 'fd&c', 'keep out of reach of children', 'inactive ingredients']) expect(ingredientStore(db).findExact(w)).toBeUndefined();
  });
});
