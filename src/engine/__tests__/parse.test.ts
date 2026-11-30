import { labels } from '../../../fixtures/labels';
import { extractCas, extractCI, extractENumber, normalize, normalizeName } from '../normalize';
import { languageSections } from '../headings';
import { parse, splitTopLevel } from '../parse';

const names = (t: string) => parse(t).items.map((i) => i.name);

describe('normalize', () => {
  it('lowercases, strips accents, standardizes punctuation', () => {
    expect(normalize('Ingrédients : Farine de BLÉ ; Sucre  [Bio]*')).toBe('ingredients : farine de ble; sucre (bio)');
  });
  it('joins hyphenated line breaks', () => {
    expect(normalize('emul-\nsifier')).toBe('emulsifier');
  });
  it('maps undisclosed-mixture conventions to one key', () => {
    expect(normalizeName('Parfum/Fragrance')).toBe('fragrance');
    expect(normalizeName('Natural Flavours')).toBe('natural flavors');
    expect(normalizeName('natural flavoring')).toBe('natural flavors');
  });
  it('drops "organic" and footnote stars', () => {
    expect(normalizeName('Organic cane sugar*')).toBe('cane sugar');
  });
});

describe('identifier patterns', () => {
  it.each([
    ['E330', 'E330'], ['e 471', 'E471'], ['E-322', 'E322'], ['e160a(ii)', 'E160A'], ['e 150d', 'E150D'],
    ['vitamin e', undefined], ['peg-100', undefined],
  ])('E-number %s', (input, out) => expect(extractENumber(input)).toBe(out));

  it('CI numbers', () => expect(extractCI('ci 77891')).toBe('CI77891'));
  it('CAS with valid check digit', () => {
    expect(extractCas('56-81-5')).toBe('56-81-5');
    expect(extractCas('7732-18-5')).toBe('7732-18-5');
    expect(extractCas('56-81-4')).toBeUndefined();
  });
});

describe('parse', () => {
  it('keeps parentheses together and nests children', () => {
    const r = parse('chocolate (sugar, cocoa butter), salt');
    expect(r.items).toHaveLength(2);
    expect(r.items[0].name).toBe('chocolate');
    expect(r.items[0].children.map((c) => c.name)).toEqual(['sugar', 'cocoa butter']);
  });

  it('removes headers, "may contain", allergen advice', () => {
    const r = parse('Ingredients: Oats (94%), Honey (6%). May contain nuts and sesame. Allergy advice: see bold.');
    expect(r.items.map((i) => [i.name, i.percent])).toEqual([['oats', 94], ['honey', 6]]);
    expect(r.mayContain).toEqual(['nuts', 'sesame']);
  });

  it('records percentages, including comma decimals', () => {
    expect(parse('Tomatoes 85,5%, basil 0,5%').items.map((i) => i.percent)).toEqual([85.5, 0.5]);
  });

  it('marks items after "contains 2% or less of" as minor', () => {
    const r = parse('Oats, sugar, contains 2% or less of salt, canola oil.');
    expect(r.items.map((i) => [i.name, !!i.minor])).toEqual([
      ['oats', false], ['sugar', false], ['salt', true], ['canola oil', true],
    ]);
  });

  it('"class: name" becomes a parent with one child', () => {
    const r = parse('Pork, Preservative: Sodium Nitrite, Antioxidant: Sodium Ascorbate.');
    expect(r.items[1]).toMatchObject({ name: 'preservative', children: [{ name: 'sodium nitrite' }] });
  });

  it('a lone identifier in parens stays with its name', () => {
    expect(names('Titanium Dioxide (CI 77891), lecithin (e322)')).toEqual(['titanium dioxide ci 77891', 'lecithin e322']);
  });

  it('semicolons, bullets, trailing "and"', () => {
    expect(names('Wheat flour; water; yeast')).toEqual(['wheat flour', 'water', 'yeast']);
    expect(names('Ingredients • Oats • Honey')).toEqual(['oats', 'honey']);
    expect(names('Tomatoes, onions, and basil.')).toEqual(['tomatoes', 'onions', 'basil']);
  });

  it('does not split "and/or" or "mono- and diglycerides"', () => {
    expect(names('palm and/or canola oil, mono- and diglycerides')).toEqual(['palm and/or canola oil', 'mono- and diglycerides']);
  });

  it('survives unbalanced parentheses and empty input', () => {
    expect(parse('Sugar, chocolate (cocoa mass, sugar').items[1].children.map((c) => c.name)).toEqual(['cocoa mass', 'sugar']);
    expect(parse('').items).toEqual([]);
    expect(parse('INGREDIENTS:').items).toEqual([]);
  });

  it('keeps extra sentences as notes, not ingredients', () => {
    const r = parse('Sugar, cocoa butter, flavouring. Milk chocolate contains cocoa solids 30% minimum.');
    expect(r.items.map((i) => i.name)).toEqual(['sugar', 'cocoa butter', 'flavouring']);
    expect(r.notes).toEqual(['milk chocolate contains cocoa solids 30% minimum']);
  });

  it('a "Contains 2% or less of" sentence after a full stop is still part of the list', () => {
    const r = parse('Sugar, cocoa butter, modified corn starch. Contains 2% or less of: soy lecithin, Red 40, TBHQ (preservative).');
    expect(r.items.map((i) => [i.name, !!i.minor])).toEqual([
      ['sugar', false], ['cocoa butter', false], ['modified corn starch', false], ['soy lecithin', true], ['red 40', true], ['tbhq', true],
    ]);
  });

  it('"Name: list. Name: list" sections become parents', () => {
    const r = parse('Noodles: wheat flour, palm oil. Seasoning: salt, sugar.');
    expect(r.items.map((i) => [i.name, i.children.map((c) => c.name)])).toEqual([
      ['noodles', ['wheat flour', 'palm oil']], ['seasoning', ['salt', 'sugar']],
    ]);
  });

  it('abbreviations with a period do not end the list', () => {
    expect(names('Milk, cultures (s. thermophilus, l. bulgaricus), salt')).toEqual(['milk', 'cultures', 'salt']);
  });

  it('active + inactive ingredient sections are one list', () => {
    expect(names('Active Ingredients: Zinc Oxide 20%. Inactive Ingredients: Water, Glycerin')).toEqual(['zinc oxide', 'water', 'glycerin']);
  });

  it('multi-language labels: first section only', () => {
    expect(names('INGREDIENTS: Aqua, Parfum. INGRÉDIENTS: Aqua, Parfum.')).toEqual(['aqua', 'parfum']);
  });

  it('percent stays on the sub-ingredient it belongs to', () => {
    const [filling] = parse('Filling (sugar, hazelnuts 13%), flour').items;
    expect(filling.percent).toBeUndefined();
    expect(filling.children[1]).toMatchObject({ name: 'hazelnuts', percent: 13 });
  });

  it('qualifier parentheticals are dropped', () => {
    expect(parse('Potassium benzoate (to protect taste), cocoa (processed with alkali)').items.every((i) => i.children.length === 0)).toBe(true);
  });

  it('splitTopLevel respects depth', () => {
    expect(splitTopLevel('a (b, c (d, e)), f')).toEqual(['a (b, c (d, e))', 'f']);
  });
});

describe('label fixtures (snapshots)', () => {
  it('has at least 50 fixtures', () => expect(labels.length).toBeGreaterThanOrEqual(50));
  it.each(labels.map((l) => [l.id, l.text]))('%s', (_id, text) => {
    expect(parse(text)).toMatchSnapshot();
  });
});

describe('makeup shade colorants (+/-)', () => {
  const shades = (t: string) => parse(t).items.filter((i) => i.shade).map((i) => i.name);
  it.each([
    ['Dimethicone, Mica. May contain/Peut contenir (+/-): CI 77891 (Titanium Dioxide), CI 77491, CI 77499.', ['ci 77891', 'ci 77491', 'ci 77499']],
    ['Paraffin, Tocopherol [+/- CI 77499, CI 15850 (Red 7 Lake)]', ['ci 77499', 'ci 15850']],
    ['Talc, Mica, Magnesium Stearate. +/-: CI 77891, CI 77007', ['ci 77891', 'ci 77007']],
    ['Talc, Mica. [+/- May Contain: CI 77891, CI 77007]', ['ci 77891', 'ci 77007']],
  ])('%s', (text, expected) => {
    expect(shades(text)).toEqual(expected);
    expect(parse(text).mayContain).toEqual([]);
  });
  it('the ingredient before the bracket stays clean', () => {
    expect(names('Paraffin, Tocopherol [+/- CI 77499]')).toEqual(['paraffin', 'tocopherol', 'ci 77499']);
  });
  it('a sub-name in brackets is marked too', () => {
    expect(parse('Wax [+/- CI 15850 (Red 7 Lake)]').items[1].children[0]).toMatchObject({ name: 'red 7 lake', shade: true });
  });
  it("a food's \"may contain\" is still cross-contact, not an ingredient", () => {
    expect(parse('Sugar, milk. May contain nuts and wheat.').mayContain).toEqual(['nuts', 'wheat']);
  });
});

describe('one ingredient per line (common on cosmetics)', () => {
  it('line breaks separate ingredients when there are no commas', () => {
    expect(names('INGREDIENTS:\nAQUA / WATER\nPROPYLENE GLYCOL\nALCOHOL DENAT.\nPARAFFIN\nGLYCERIN')).toEqual(['aqua / water', 'propylene glycol', 'alcohol denat', 'paraffin', 'glycerin']);
  });
  it('a comma list that wraps across lines is unchanged', () => {
    expect(names('Ingredients: water, glycerin,\nsodium chloride, citric\nacid')).toEqual(['water', 'glycerin', 'sodium chloride', 'citric acid']);
  });
  it('"may contain" + colorants on its own line is a shade list', () => {
    const r = parse('Talc\nMica\nDimethicone\nMagnesium Stearate\nMAY CONTAIN / PEUT CONTENIR\nCI 77499 / IRON OXIDES\nCI 77891 / TITANIUM DIOXIDE');
    expect(r.items.filter((i) => i.shade).map((i) => i.name)).toEqual(['ci 77499 / iron oxides', 'ci 77891 / titanium dioxide']);
    expect(r.mayContain).toEqual([]);
  });
});

describe('formula codes printed with cosmetic lists', () => {
  it.each(['G684912 INGREDIENTS: AQUA, GLYCERIN', 'INGREDIENTS G684942, AQUA, GLYCERIN', 'Ingredients: G853331 Aqua, Glycerin'])('%s', (t) => {
    expect(names(t)).toEqual(['aqua', 'glycerin']);
  });
});

describe('connectors', () => {
  it.each(['Water, salt, ou sugar', 'Water, salt, or, sugar', 'Eau, sel et sucre'])('%s', (t) => {
    expect(names(t).every((n) => !/^(ou|or|et)$/.test(n))).toBe(true);
    expect(names(t).at(-1)).toMatch(/sugar|sucre/);
  });
});

describe('bilingual "or" in brackets', () => {
  it('"(ou)" is a translation, not a sub-ingredient', () => {
    expect(parse('Sodium chloride, kaolin or (ou) titanium dioxide.').items.at(-1)).toMatchObject({ name: 'kaolin or titanium dioxide', children: [] });
  });
});

describe('photos of curved tubes (header and line ends cut off)', () => {
  const OCR = 'N) Verzorgande handcrème (FR) Crème de soin pour ma\nDa Pflegende Handcreme (ES) Crema de culdado de me\nlardarnde handkräm (NO) Pleiende håndkrem. Ingredi\nua, Coco-Caprylate/Caprate, Mangifera ndica Seed &\nBcerin, Glyceryl Stearate, Glyceryl Stearate Citrate. Be\nDyza Sativa Starch, Parfum, Cetearyl Alcohol, Rosa Ca\nBed Oil, Sodium Levulinate, Tocopherol, Sodium Hyaur\nlathan Gum, Sodium Anisate, Helianthus Annuus Se:\nraloci, Citric Acid, Hexyl Cinnarmal, Limonene, Ger\ntonellol, Citral.';
  it('a cut-off "Ingredi" header still starts the list; the product name before it is dropped', () => {
    const n = names(OCR);
    expect(n[0]).toBe('ua');
    expect(n.some((x) => /handcreme|creme de soin/.test(x))).toBe(false);
  });
  it('a full stop that was really a comma does not end the list', () => {
    expect(names(OCR)).toEqual(expect.arrayContaining(['parfum', 'tocopherol', 'citric acid', 'citral']));
    expect(parse(OCR).notes).toEqual([]);
  });
  it('prose after the list is still a note', () => {
    expect(parse('Water, salt, sugar. Store in a cool, dry place, away from sunlight.').notes).toHaveLength(1);
  });
});

describe('headings in other languages', () => {
  it.each([
    ['Ingrediënten: suiker, tarwebloem, zout.', ['suiker', 'tarwebloem', 'zout']],
    ['Składniki: cukier, mąka pszenna, sól.', ['cukier', 'maka pszenna', 'sol']],
    ['Složení: cukr, pšeničná mouka, sůl.', ['cukr', 'psenicna mouka', 'sul']],
    ['Ingredienser: socker, vetemjöl, salt.', ['socker', 'vetemjol', 'salt']],
    ['Összetevők: cukor, búzaliszt, só.', ['cukor', 'buzaliszt', 'so']],
  ])('%s', (text, names) => {
    expect(parse(text).items.map((i) => i.name)).toEqual(names);
  });

  it('a label in two languages keeps the first list; each language is offered as a section', () => {
    const text = 'Ingrediënten: suiker, zout. Ingrédients: sucre, sel.';
    expect(parse(text).items.map((i) => i.name)).toEqual(['suiker', 'zout']);
    expect(languageSections(text)).toEqual(['Ingrediënten: suiker, zout.', 'Ingrédients: sucre, sel.']);
  });
});

describe('Health Canada natural health products: medicinal and non-medicinal ingredients', () => {
  const EN = 'DIRECTIONS: ADULTS AND CHILDREN 6 YEARS AND OVER, DISSOLVE THREE LOZENGES SLOWLY IN THE MOUTH, ONE AT A TIME. USE AS REQUIRED. MEDICINAL\nINGREDIENT: MENTHOL 2.0 mg/LOZENGE. NON-MEDICINAL INGREDIENTS (ALPHABETICAL): FD&C BLUE NO. 1, FD&C RED NO. 40, FD&C YELLOW NO. 5,\nFLAVOURS (CARAMEL, HONEY, MINT, VANILLA), GLUCOSE SYRUP, HONEY, MEDIUM CHAIN TRIGLYCERIDES, SOY LECITHIN, SUGAR.\nCONTAINS: SOY.\nCAUTION: IF SYMPTOMS ARE SEVERE, WORSEN, PERSIST FOR MORE THAN 2 DAYS, OR ARE ACCOMPANIED BY HIGH FEVER, CONSULT A DOCTOR.';
  const FR = "INGRÉDIENT MÉDICINAL : 2,0 mg DE MENTHOL/PASTILLE. INGRÉDIENTS NON MÉDICINAUX : AD&C BLEU Nº 1, AD&C ROUGE Nº 40, AD&C JAUNE Nº 5,\nARÔMES (CARAMEL, MIEL, MENTHE, VANILLE), SIROP DE GLUCOSE, MIEL, TRIGLYCÉRIDES À CHAÎNE MOYENNE, LÉCITHINE DE SOJA, SUCRE.\nCONTIENT : SOJA.\nMISE EN GARDE : SI LES SYMPTÔMES SONT SÉVÈRES, S'AGGRAVENT, CONSULTER UN MÉDECIN.";

  it('one list from both parts, the dose taken off the medicinal ingredient, and the caution left out', () => {
    expect(names(EN)).toEqual(['menthol', 'fd&c blue no. 1', 'fd&c red no. 40', 'fd&c yellow no. 5', 'flavours', 'glucose syrup', 'honey', 'medium chain triglycerides', 'soy lecithin', 'sugar']);
    expect(parse(EN).items.find((i) => i.name === 'flavours')!.children.map((c) => c.name)).toEqual(['caramel', 'honey', 'mint', 'vanilla']);
  });

  it('the French list too ("2,0 mg de menthol/pastille" is menthol)', () => {
    expect(names(FR)).toEqual(['menthol', 'ad&c bleu nº 1', 'ad&c rouge nº 40', 'ad&c jaune nº 5', 'aromes', 'sirop de glucose', 'miel', 'triglycerides a chaine moyenne', 'lecithine de soja', 'sucre']);
  });

  it('English and French are two sections, split at the medicinal heading, never at the non-medicinal one', () => {
    const secs = languageSections(`${EN}\n${FR}`);
    expect(secs).toHaveLength(2);
    expect(secs[0]).toMatch(/^MEDICINAL\s+INGREDIENT: MENTHOL/);
    expect(secs[1]).toMatch(/^INGRÉDIENT MÉDICINAL/);
  });

  it('a list with only the non-medicinal heading starts there; US Drug Facts still joins active and inactive', () => {
    expect(names('Lozenge. Non-medicinal ingredients: sugar, glucose syrup, menthol.')).toEqual(['sugar', 'glucose syrup', 'menthol']);
    expect(names('Active ingredient: Zinc oxide 20%. Inactive ingredients: water, glycerin.')).toEqual(['zinc oxide', 'water', 'glycerin']);
  });

  it('doses come off the name: "per tablet", units, a decimal comma', () => {
    expect(names('Medicinal ingredients: Zinc 10 mg per tablet, Vitamin C 250 mg, Vitamin D3 1000 IU. Non-medicinal ingredients: cellulose.')).toEqual(['zinc', 'vitamin c', 'vitamin d3', 'cellulose']);
  });
});
