// Two photos of a rounded bottle: each loses different words at its edges.
import { listItems, mergeReadings, sameItem } from '../mergeText';

const LEFT = `N) Verzorgande handcrème (FR) Crème de soin pour ma
Da Pflegende Handcreme (ES) Crema de culdado de me
lardarnde handkräm (NO) Pleiende håndkrem. Ingredi
ua, Coco-Caprylate/Caprate, Mangifera ndica Seed &
Bcerin, Glyceryl Stearate, Glyceryl Stearate Citrate. Be
Dyza Sativa Starch, Parfum, Cetearyl Alcohol, Rosa Ca
Bed Oil, Sodium Levulinate, Tocopherol, Sodium Hyaur
lathan Gum, Sodium Anisate, Helianthus Annuus Se:
raloci, Citric Acid, Hexyl Cinnarmal, Limonene, Ger
tonellol, Citral.`;

// The bottle turned: the right-hand ends of the lines, the left-hand starts lost.
const RIGHT = `de soin pour mains (DE) Pflegende Handcreme
håndkrem. Ingredients:
Caprylate/Caprate, Mangifera Indica Seed Butter,
Stearate, Glyceryl Stearate Citrate, Betaine,
Starch, Parfum, Cetearyl Alcohol, Rosa Canina Fruit Oil,
Levulinate, Tocopherol, Sodium Hyaluronate, Xanthan Gum,
Anisate, Helianthus Annuus Seed Oil, Linalool,
Acid, Hexyl Cinnamal, Limonene, Geraniol, Citronellol,
Citral.`;

const KNOWN = new Set(['mangifera indica seed butter', 'betaine', 'rosa canina fruit oil', 'sodium hyaluronate', 'xanthan gum', 'helianthus annuus seed oil', 'linalool', 'hexyl cinnamal', 'geraniol', 'citronellol', 'glyceryl stearate', 'tocopherol']);
const isKnown = (s: string) => KNOWN.has(s.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim());

describe('joining two photos of one list', () => {
  it('reads the list part of each photo', () => {
    expect(listItems(RIGHT)[0]).toBe('Caprylate/Caprate');
    expect(listItems(LEFT)[0]).toBe('ua');
  });

  it('pairs readings that lost letters at an edge', () => {
    expect(sameItem('Bcerin', 'Glycerin')).toBe(true);
    expect(sameItem('tonellol', 'Citronellol')).toBe(true);
    expect(sameItem('Caprylate/Caprate', 'Coco-Caprylate/Caprate')).toBe(true);
    expect(sameItem('Parfum', 'Citral')).toBe(false);
  });

  it('keeps the complete reading of each ingredient and adds what only one photo caught', () => {
    const r = mergeReadings(LEFT, RIGHT, isKnown);
    for (const want of ['Coco-Caprylate/Caprate', 'Mangifera Indica Seed Butter', 'Betaine', 'Rosa Canina Fruit Oil', 'Sodium Hyaluronate', 'Xanthan Gum', 'Helianthus Annuus Seed Oil', 'Linalool', 'Hexyl Cinnamal', 'Geraniol', 'Citronellol', 'Citral']) {
      expect(r.items).toContain(want);
    }
    // In order, and nothing doubled.
    expect(r.items.indexOf('Parfum')).toBeLessThan(r.items.indexOf('Tocopherol'));
    expect(r.items.filter((x) => x === 'Parfum')).toHaveLength(1);
    expect(r.items.filter((x) => /cinna/i.test(x))).toHaveLength(1);
    expect(r.text.startsWith('Ingredients: ')).toBe(true);
  });

  it('drops pieces that were two ingredients fused at a clipped line end, and needs no database to do it', () => {
    const r = mergeReadings(LEFT, RIGHT);
    expect(r.items.some((x) => /hyaur|lathan|tonellol|& bcerin/i.test(x))).toBe(false);
    expect(r.items).toEqual(expect.arrayContaining(['Sodium Hyaluronate', 'Xanthan Gum', 'Geraniol', 'Citronellol', 'Mangifera Indica Seed Butter', 'Rosa Canina Fruit Oil']));
  });

  it('one empty reading leaves the other as it was', () => {
    expect(mergeReadings('Water, salt', '').items).toEqual(['Water', 'salt']);
  });
});
