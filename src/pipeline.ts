// One pipeline for every way in (barcode, label photo, typed): parse -> match -> score.
// Pure: takes a store, never touches the network.
import { match } from './engine/match';
import { nutritionScore, type FoodCategory, type NutritionScore, type Nutriments } from './engine/nutrition';
import { parse } from './engine/parse';
import { defaultRubric, type Rubric } from './engine/rubric';
import { scoreProduct, type PersonalPrefs } from './engine/scoreProduct';
import type { IngredientStore, Market, MatchResult, ParseResult, ProductScore, UseType } from './engine/types';

export interface AnalyseInput {
  ingredientsText: string;
  useType: UseType;
  homeMarket: Market;
  today?: string;
  prefs?: PersonalPrefs;
  /** Foods only. */
  nutriments?: Nutriments | null;
  foodCategory?: FoodCategory | null;
}

export interface Analysis {
  parsed: ParseResult;
  matches: MatchResult[];
  ingredients: ProductScore;
  /** null = no nutrition data (or not a food). Never merged with the ingredient score. */
  nutrition: NutritionScore | null;
}

export function analyse(input: AnalyseInput, store: IngredientStore, rubric: Rubric = defaultRubric): Analysis {
  const parsed = parse(input.ingredientsText);
  const matches = match(parsed.items, store, rubric);
  const ingredients = scoreProduct(
    matches, store,
    { useType: input.useType, homeMarket: input.homeMarket, today: input.today ?? new Date().toISOString().slice(0, 10) },
    input.prefs ?? {}, rubric,
  );
  const nutrition = input.useType === 'ingested' && input.nutriments && input.foodCategory
    ? nutritionScore(withSweeteners(input.nutriments, matches), input.foodCategory, rubric)
    : null;
  return { parsed, matches, ingredients, nutrition };
}

/** Drinks with non-nutritive sweeteners get extra points; detect them from the matched E-numbers too. */
function withSweeteners(n: Nutriments, matches: MatchResult[]): Nutriments {
  if (n.sweeteners) return n;
  const leaves = (ms: MatchResult[]): MatchResult[] => ms.flatMap((m) => [m, ...leaves(m.children)]);
  const sweet = leaves(matches).some((m) => {
    const e = m.ingredient?.e_number;
    const num = e ? Number(e.replace(/\D/g, '')) : NaN;
    return num >= 950 && num <= 969;
  });
  return sweet ? { ...n, sweeteners: true } : n;
}

/**
 * Does database ingredient text look like a real list? Crowd data is sometimes junk
 * ("Arekushisu 11 25.04.22"); then the app asks for a label photo instead.
 */
export function ingredientsLookUsable(text: string | null, store: IngredientStore): boolean {
  if (!text || text.trim().length < 3) return false;
  const items = parse(text).items;
  if (items.length === 0) return false;
  const results = match(items, store); // can be longer than items: run-together names are split
  const matched = results.filter((m) => m.ingredient || m.children.some((c) => c.ingredient)).length;
  return results.length === 1 ? matched === 1 : matched / results.length >= 0.4;
}
