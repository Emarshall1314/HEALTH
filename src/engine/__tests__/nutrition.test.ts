// Nutri-Score 2023. Expected values below are hand-computed from the published 2023 tables.
// TODO(Phase 1 done-when): cross-check 30 foods against Santé publique France's official calculator
// and add them as cases here. Not done yet: the calculator was not reachable from the build machine.
import { nutritionScore, pointsFor, type FoodCategory, type Nutriments } from '../nutrition';

type Case = [string, FoodCategory, Nutriments, { grade: string; points: number; score: number }];

const cases: Case[] = [
  ['cola (sugared drink)', 'drink',
    { energy_kj: 180, sugars: 10.6, saturated_fat: 0, salt: 0, protein: 0 },
    { grade: 'E', points: 12, score: 18 }],
  ['diet cola (sweetener points)', 'drink',
    { energy_kj: 1, sugars: 0, saturated_fat: 0, salt: 0.02, protein: 0, sweeteners: true },
    { grade: 'C', points: 4, score: 53 }],
  ['rolled oats', 'general',
    { energy_kj: 1580, sugars: 1, saturated_fat: 1.2, salt: 0.02, protein: 13, fibre: 10 },
    { grade: 'A', points: -5, score: 86 }],
  ['olive oil (fats rules, counts as FVL)', 'fats',
    { energy_kj: 3700, sugars: 0, saturated_fat: 14, fat: 100, salt: 0, protein: 0, fvl_percent: 100 },
    { grade: 'B', points: 0, score: 65 }],
  ['cheddar (protein counted for cheese)', 'cheese',
    { energy_kj: 1700, sugars: 0.1, saturated_fat: 21, salt: 1.8, protein: 25 },
    { grade: 'D', points: 16, score: 25 }],
  ['beef mince 5% (red meat protein cap 2)', 'red_meat',
    { energy_kj: 520, sugars: 0, saturated_fat: 2.2, salt: 0.2, protein: 21 },
    { grade: 'B', points: 1, score: 79 }],
  ['sugary cereal (protein excluded, N >= 11)', 'general',
    { energy_kj: 1600, sugars: 35, saturated_fat: 1, salt: 0.9, protein: 7, fibre: 3 },
    { grade: 'D', points: 18, score: 20 }],
];

describe('nutritionScore', () => {
  it.each(cases)('%s', (_name, cat, n, exp) => {
    const r = nutritionScore(n, cat);
    expect({ grade: r.grade, points: r.points, score: r.score }).toEqual(exp);
  });

  it('water is the only drink that gets A', () => {
    expect(nutritionScore({ energy_kj: 0, sugars: 0, saturated_fat: 0, salt: 0, protein: 0 }, 'water').grade).toBe('A');
    expect(nutritionScore({ energy_kj: 0, sugars: 0, saturated_fat: 0, salt: 0, protein: 0 }, 'drink').grade).toBe('B');
  });

  it('grade letters map onto the app bands', () => {
    const bands = { A: 'great', B: 'good', C: 'caution', D: 'avoid', E: 'avoid' } as const;
    for (const [, cat, n] of cases) {
      const r = nutritionScore(n, cat);
      expect(r.band).toBe(bands[r.grade]);
    }
  });

  it('points = thresholds strictly exceeded', () => {
    expect(pointsFor(3.4, [3.4, 6.8])).toBe(0);
    expect(pointsFor(3.5, [3.4, 6.8])).toBe(1);
  });
});
