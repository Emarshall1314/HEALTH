import { labelReadingScore, nutritionReadingScore, pickReading, rereadPlan } from '../reread';

const known = new Set(['water', 'glycerin', 'cetearyl alcohol', 'phenoxyethanol']);
const isKnown = (n: string) => known.has(n.toLowerCase().trim());

describe('closer re-read of the box', () => {
  it('enlarges small print to a readable line height, within limits', () => {
    const box = { left: 100, top: 200, right: 1100, bottom: 600 };
    expect(rereadPlan(box, 3000, 4000, [11, 11, 12, 22])?.scale).toBe(3); // tiny print: capped at 3x
    expect(rereadPlan(box, 3000, 4000, [22, 22, 22])?.scale).toBe(2);
    expect(rereadPlan(box, 3000, 4000, [60, 60])?.scale).toBe(1); // already big: never shrunk
    expect(rereadPlan({ left: 0, top: 0, right: 3000, bottom: 2000 }, 3000, 4000, [10])?.scale).toBeCloseTo(1.33, 2); // max side 4000
  });

  it('keeps the crop inside the photo and skips a box too small to read', () => {
    expect(rereadPlan({ left: -20, top: 3900, right: 500, bottom: 4200 }, 3000, 4000, [40])).toMatchObject({ originX: 0, originY: 3900, width: 500, height: 100 });
    expect(rereadPlan({ left: 10, top: 10, right: 20, bottom: 300 }, 3000, 4000, [40])).toBeNull();
  });

  it('picks the reading that recognises more ingredients; the first wins ties; empty never wins', () => {
    const garbled = 'Ingred1ents: Wter, Glyc3r1n, Cetaryl Alc0hol, Phen0xyethan0l.';
    const clean = 'Ingredients: Water, Glycerin, Cetearyl Alcohol, Phenoxyethanol.';
    const score = (t: string) => labelReadingScore(t, isKnown);
    expect(pickReading([garbled, clean], score)).toEqual({ text: clean, index: 1 });
    expect(pickReading([clean, clean], score).index).toBe(0);
    expect(pickReading(['', garbled], score).index).toBe(1);
    expect(pickReading(['', '  '], score).index).toBe(-1);
  });

  it('scores nutrition readings by nutrients with numbers', () => {
    expect(nutritionReadingScore('Energy 1500 kJ\nFat 12 g\nSugars 30 g\nSalt 0.5 g')).toBe(4);
    expect(nutritionReadingScore('Enrgy l5OO kJ\nF@t l2 g')).toBe(0);
  });
});
