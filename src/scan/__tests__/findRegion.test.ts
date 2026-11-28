import { findRegion, textInBox, type TextBlock } from '../findRegion';

const b = (text: string, left: number, top: number, right: number, bottom: number): TextBlock => ({ text, frame: { left, top, right, bottom } });

describe('finding the ingredient list in a photo', () => {
  const photo = [
    b('CRUNCHY OAT BARS', 100, 50, 900, 150),
    b('Nutrition Facts\nValeur nutritive\nPer 1 bar (40 g)\nCalories 190', 600, 300, 1000, 900),
    b('INGREDIENTS: Whole grain oats, sugar, canola oil,', 80, 320, 560, 360),
    b('rice flour, honey, brown sugar syrup, salt, soy', 80, 368, 560, 408),
    b('lecithin, baking soda, natural flavour.', 80, 416, 520, 456),
    b('CONTAINS: Soy. May contain peanuts.', 80, 470, 520, 505),
    b('Best before: see bottom of box', 80, 700, 500, 740),
  ];

  it('starts at the heading and follows the list down, stopping at the allergy line', () => {
    const r = findRegion(photo, 1080, 1440)!;
    expect(r.left).toBeLessThan(80);
    expect(r.top).toBeLessThan(320);
    expect(r.bottom).toBeGreaterThan(456);
    expect(r.bottom).toBeLessThan(520);
    expect(r.right).toBeLessThan(600); // not the nutrition table next to it
  });

  it('works without a heading by picking the comma-dense block', () => {
    const r = findRegion([b('Product of Canada', 0, 0, 300, 30), b('Water, glycerin, cetearyl alcohol, fragrance, phenoxyethanol', 50, 200, 700, 260)], 800, 800)!;
    expect(r.top).toBeLessThan(200);
    expect(r.bottom).toBeGreaterThan(260);
  });

  it('finds the nutrition table for the nutrition photo', () => {
    const r = findRegion(photo, 1080, 1440, 'nutrition')!;
    expect(r.left).toBeLessThan(600);
    expect(r.left).toBeGreaterThan(500);
  });

  it('returns null when there is nothing that looks like a list', () => {
    expect(findRegion([b('Hello', 0, 0, 100, 20)], 500, 500)).toBeNull();
    expect(findRegion([], 500, 500)).toBeNull();
  });

  it('stays inside the image', () => {
    const r = findRegion([b('Ingredients: a, b, c, d', 0, 0, 500, 20)], 500, 500)!;
    expect(r.left).toBe(0);
    expect(r.top).toBe(0);
    expect(r.right).toBe(500);
  });
});

describe('text inside the box', () => {
  it('keeps only lines inside, in reading order', () => {
    const lines = [
      { text: 'rice flour, honey,', frame: { left: 80, top: 368, right: 560, bottom: 408 } },
      { text: 'INGREDIENTS: oats, sugar,', frame: { left: 80, top: 320, right: 560, bottom: 360 } },
      { text: 'Calories 190', frame: { left: 650, top: 330, right: 900, bottom: 360 } },
    ];
    expect(textInBox(lines, { left: 60, top: 300, right: 580, bottom: 420 })).toBe('INGREDIENTS: oats, sugar,\nrice flour, honey,');
  });
});
