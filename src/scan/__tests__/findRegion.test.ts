import { findRegion, textInBox, turnBox, turnOf, unturnBox, type TextBlock } from '../findRegion';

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

describe('sideways, upside-down and awkward labels', () => {
  const line = (text: string, left: number, top: number, right: number, bottom: number) => ({ text, frame: { left, top, right, bottom } });
  const block = (lines: ReturnType<typeof line>[]): TextBlock => ({
    text: lines.map((l) => l.text).join('\n'), lines,
    frame: lines.reduce((a, l) => ({ left: Math.min(a.left, l.frame.left), top: Math.min(a.top, l.frame.top), right: Math.max(a.right, l.frame.right), bottom: Math.max(a.bottom, l.frame.bottom) }), { left: 1e9, top: 1e9, right: -1e9, bottom: -1e9 }),
  });
  const LIST = ['INGREDIENTS: SUGAR, WHEAT FLOUR, PALM OIL,', 'COCOA, SKIM MILK POWDER, SOY LECITHIN,', 'SALT, BAKING SODA, NATURAL FLAVOUR,', 'VANILLA EXTRACT, CITRIC ACID.'];

  it('turning a box and back gives the same box', () => {
    const box = { left: 100, top: 200, right: 300, bottom: 650 };
    for (const t of [0, 90, 180, 270] as const) expect(unturnBox(turnBox(box, t, 1000, 1400), t, 1000, 1400)).toEqual(box);
  });

  it('reads a list printed up the side of a box (tall line boxes) in order', () => {
    // Reads top to bottom: the first line is the rightmost.
    const lines = LIST.map((t, i) => line(t, 640 - i * 50, 200, 680 - i * 50, 900));
    expect(turnOf(lines, 1000, 1400)).toBe(270);
    const r = findRegion([block(lines)], 1000, 1400)!;
    expect(r.left).toBeLessThan(490);
    expect(r.right).toBeGreaterThan(680);
    expect(textInBox(lines, r, 1000, 1400)).toBe(LIST.join('\n'));
    // ...and the other way up: the first line is the leftmost.
    const other = LIST.map((t, i) => line(t, 300 + i * 50, 200, 340 + i * 50, 900));
    expect(textInBox(other, { left: 0, top: 0, right: 1000, bottom: 1400 }, 1000, 1400)).toBe(LIST.join('\n'));
  });

  it('reads an upside-down list in order', () => {
    const lines = LIST.map((t, i) => line(t, 100, 800 - i * 45, 900, 840 - i * 45));
    expect(turnOf(lines, 1000, 1400)).toBe(180);
    expect(textInBox(lines, { left: 0, top: 0, right: 1000, bottom: 1400 }, 1000, 1400)).toBe(LIST.join('\n'));
  });

  it('a heading a little lower than the first line (bigger, bold) still comes first', () => {
    const lines = [line('INGREDIENTS:', 80, 306, 300, 352), line('Sweet potatoes, sunflower oil,', 310, 300, 900, 340), line('sea salt.', 80, 356, 300, 392)];
    expect(textInBox(lines, { left: 0, top: 280, right: 1000, bottom: 400 })).toBe('INGREDIENTS:\nSweet potatoes, sunflower oil,\nsea salt.');
  });

  it('anchors on the real list, not "Contains milk ingredients."', () => {
    const r = findRegion([
      b('CONTAINS WHEAT AND MILK\nINGREDIENTS.', 700, 2300, 1100, 2380),
      b('Ingredients: Sugar, Enriched Flour (wheat flour,\nniacin, iron), Palm Oil, Cocoa, Salt.', 700, 1640, 1200, 1760),
    ], 2000, 2700)!;
    expect(r.top).toBeLessThan(1640);
    expect(r.bottom).toBeLessThan(2300);
  });

  it('takes in the list beside a heading that stands on its own', () => {
    const r = findRegion([b('INGREDIENTS:', 80, 300, 300, 340), b('sugar, flour, salt, water,\nyeast, sunflower oil.', 320, 300, 900, 390)], 1000, 1000)!;
    expect(r.right).toBeGreaterThan(900);
  });

  it('knows the heading in other languages', () => {
    for (const h of ['Ingrediënten', 'Składniki', 'Složení', 'Összetevők', 'Ingredienser', 'ΣΥΣΤΑΤΙΚΑ', 'Состав']) {
      const r = findRegion([b('Product of Europe', 0, 0, 300, 30), b(`${h}: a, b, c`, 0, 500, 400, 540), b('x, y, z, w, v, u, t', 0, 900, 400, 940)], 500, 1000)!;
      expect(r.top).toBeGreaterThan(400);
      expect(r.top).toBeLessThan(500);
    }
  });
});
