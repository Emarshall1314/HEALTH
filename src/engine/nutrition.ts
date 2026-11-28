// Nutri-Score (2023 revision) as a pure function, mapped onto 0–100.
// Never merged with the ingredient score.
import { bandFor, defaultRubric, type Rubric } from './rubric';
import type { BandId } from './types';

export type FoodCategory = 'general' | 'cheese' | 'red_meat' | 'fats' | 'drink' | 'water';

/** All values per 100 g (or 100 ml for drinks). */
export interface Nutriments {
  energy_kj: number;
  sugars: number;
  saturated_fat: number;
  /** Total fat; needed only for the fats/oils/nuts category. */
  fat?: number;
  /** Total carbohydrate (for diet checks such as keto; not used by Nutri-Score). */
  carbs?: number;
  salt: number;
  protein: number;
  fibre?: number;
  /** % fruit, vegetables and legumes. */
  fvl_percent?: number;
  /** Drinks only: non-nutritive sweeteners present. */
  sweeteners?: boolean;
}

export interface NutritionScore {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'E';
  points: number;
  band: BandId;
  negative: Record<string, number>;
  positive: Record<string, number>;
  proteinCounted: boolean;
  category: FoodCategory;
}

/** Points = number of thresholds the value strictly exceeds. */
export function pointsFor(value: number, thresholds: number[]): number {
  let p = 0;
  for (const t of thresholds) if (value > t) p++;
  return p;
}

function fvlPoints(pct: number, table: [number, number][]): number {
  let p = 0;
  for (const [t, pts] of table) if (pct > t) p = pts;
  return p;
}

function gradeFor(points: number, table: [string, number][], fallback: string): string {
  for (const [g, max] of table) if (points <= max) return g;
  return fallback;
}

export function nutritionScore(n: Nutriments, category: FoodCategory, rubric: Rubric = defaultRubric): NutritionScore {
  const T = rubric.nutrition.tables;
  const g = T.general;

  if (category === 'water') {
    return { score: 100, grade: 'A', points: 0, band: bandFor(100, rubric), negative: {}, positive: {}, proteinCounted: false, category };
  }

  const negative: Record<string, number> = {};
  const positive: Record<string, number> = {};
  let proteinCounted = true;
  let points: number;
  let grade: string;
  let boundsKey: 'general' | 'fats' | 'drink';

  if (category === 'drink') {
    const d = T.drink;
    negative.energy = pointsFor(n.energy_kj, d.energy_kj);
    negative.sugars = pointsFor(n.sugars, d.sugars);
    negative.saturated_fat = pointsFor(n.saturated_fat, g.saturated_fat);
    negative.salt = pointsFor(n.salt, g.salt);
    negative.sweeteners = n.sweeteners ? d.sweetener_points : 0;
    positive.protein = pointsFor(n.protein, d.protein);
    positive.fibre = pointsFor(n.fibre ?? 0, g.fibre);
    positive.fvl = fvlPoints(n.fvl_percent ?? 0, d.fvl_points);
    points = sum(negative) - sum(positive);
    grade = gradeFor(points, d.grades, 'E');
    boundsKey = 'drink';
  } else if (category === 'fats') {
    const f = T.fats;
    const fat = n.fat ?? 0;
    negative.energy_from_satfat = pointsFor(n.saturated_fat * f.kj_per_g_satfat, f.energy_from_satfat_kj);
    negative.sugars = pointsFor(n.sugars, g.sugars);
    negative.satfat_ratio = pointsFor(fat > 0 ? (n.saturated_fat / fat) * 100 : 0, f.satfat_ratio_pct);
    negative.salt = pointsFor(n.salt, g.salt);
    const N = sum(negative);
    proteinCounted = N < f.protein_excluded_from_negative;
    positive.protein = proteinCounted ? pointsFor(n.protein, g.protein) : 0;
    positive.fibre = pointsFor(n.fibre ?? 0, g.fibre);
    positive.fvl = fvlPoints(n.fvl_percent ?? 0, g.fvl_points);
    points = N - sum(positive);
    grade = gradeFor(points, f.grades, 'E');
    boundsKey = 'fats';
  } else {
    negative.energy = pointsFor(n.energy_kj, g.energy_kj);
    negative.sugars = pointsFor(n.sugars, g.sugars);
    negative.saturated_fat = pointsFor(n.saturated_fat, g.saturated_fat);
    negative.salt = pointsFor(n.salt, g.salt);
    const N = sum(negative);
    proteinCounted = category === 'cheese' || N < g.protein_excluded_from_negative;
    let protein = proteinCounted ? pointsFor(n.protein, g.protein) : 0;
    if (category === 'red_meat') protein = Math.min(protein, g.red_meat_protein_cap);
    positive.protein = protein;
    positive.fibre = pointsFor(n.fibre ?? 0, g.fibre);
    positive.fvl = fvlPoints(n.fvl_percent ?? 0, g.fvl_points);
    points = N - sum(positive);
    grade = gradeFor(points, g.grades, 'E');
    boundsKey = 'general';
  }

  const [lo, hi] = rubric.nutrition.grade_ranges[grade];
  const [pMin, pMax] = rubric.nutrition.points_bounds[boundsKey][grade];
  const clamped = Math.min(pMax, Math.max(pMin, points));
  const t = pMax === pMin ? 1 : (pMax - clamped) / (pMax - pMin); // fewer points = better
  const score = Math.round(lo + t * (hi - lo));

  return { score, grade: grade as NutritionScore['grade'], points, band: bandFor(score, rubric), negative, positive, proteinCounted, category };
}

function sum(r: Record<string, number>): number {
  return Object.values(r).reduce((a, b) => a + b, 0);
}
