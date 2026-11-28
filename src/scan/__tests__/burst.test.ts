// A burst of stills taken while a rounded bottle turns: each sees a different slice of every line.
import { joinBurst, type BurstReading } from '../burst';

const reading = (lines: string[]): BurstReading => {
  const ls = lines.map((text, k) => ({ text, frame: { left: 100, top: 300 + k * 45, right: 900, bottom: 340 + k * 45 } }));
  return { width: 1000, height: 1400, blocks: [{ text: lines.join('\n'), frame: { left: 100, top: 300, right: 900, bottom: 340 + lines.length * 45 }, lines: ls }] };
};

// Turning left to right: the first sees the starts of lines, the last the ends.
const SHOTS = [
  reading(['Ingredients: Aqua, Glycerin, Cetearyl', 'Alcohol, Caprylic/Capric Trigly', 'Butyrospermum Parkii Bu', 'Tocopherol, Parfum, Lin']),
  reading(['Ingredients: Aqua, Glycerin, Cetearyl Alcohol,', 'Caprylic/Capric Triglyceride, Butyrospermum', 'Parkii Butter, Tocopherol, Parfum, Linalool,', 'Limonene, Citral.']),
  reading(['Glycerin, Cetearyl Alcohol,', 'Capric Triglyceride, Butyrospermum', 'Parkii Butter, Tocopherol, Parfum, Linalool,', 'Limonene, Citral.']),
  reading(['Made in the Netherlands', 'www.example.com']), // the back of the bottle: no list
];

describe('hold-to-burst', () => {
  it('joins the photos that show the list, in order, and skips the ones that do not', () => {
    const r = joinBurst(SHOTS);
    expect(r.used).toBe(3);
    expect(r.skipped).toBe(1);
    for (const want of ['Aqua', 'Glycerin', 'Cetearyl Alcohol', 'Caprylic/Capric Triglyceride', 'Butyrospermum Parkii Butter', 'Tocopherol', 'Parfum', 'Linalool', 'Limonene', 'Citral']) {
      expect(r.text).toContain(want);
    }
    expect(r.text.match(/Parfum/g)).toHaveLength(1);
  });

  it('adds to the text so far when the burst is an extra photo', () => {
    const r = joinBurst([SHOTS[2]], undefined, 'Ingredients: Aqua, Glycerin, Cetearyl Alcohol');
    expect(r.text).toContain('Aqua');
    expect(r.text).toContain('Citral');
  });

  it('nothing usable: empty text', () => {
    expect(joinBurst([SHOTS[3]])).toMatchObject({ text: '', used: 0, skipped: 1 });
  });
});
