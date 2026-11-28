// Open Food Facts / Open Beauty Facts barcode lookup. The universal v3 endpoint with
// product_type=all redirects beauty products to OBF, so one request covers both.
import type { FoodCategory, Nutriments } from '../engine/nutrition';
import type { UseType } from '../engine/types';

export const APP_NAME = 'HealthinessScanner';
export const APP_VERSION = '0.3.0';
/** OFF asks every client to identify itself. No personal contact details. */
export const USER_AGENT = `${APP_NAME}/${APP_VERSION} (personal, non-commercial)`;

const FIELDS = [
  'code', 'product_name', 'product_name_en', 'product_name_fr', 'brands', 'product_type', 'ingredients_text',
  'ingredients_text_en', 'ingredients_text_fr', 'nutriments', 'nova_group', 'nutriscore_grade', 'categories_tags',
  'last_modified_t', 'quantity',
].join(',');

export type ProductType = 'food' | 'beauty';

export interface OffProduct {
  barcode: string;
  name: string;
  brand?: string;
  productType: ProductType;
  /** null when the database has no ingredient list: go to the label photo. */
  ingredientsText: string | null;
  ingredientsLang?: string;
  nutriments: Nutriments | null;
  /** Which Nutri-Score rules apply; null = not applicable (e.g. alcohol). */
  foodCategory: FoodCategory | null;
  novaGroup?: number;
  nutriscoreGrade?: string;
  categories: string[];
  /** Best guess at how it's used; `useTypeGuessed` means ask once. */
  useType: UseType;
  useTypeGuessed: boolean;
  lastModified?: string;
  source: 'OFF' | 'OBF' | 'OPF' | 'OPFF';
}

export type LookupResult =
  | { status: 'found'; product: OffProduct }
  | { status: 'not_found' }
  | { status: 'offline'; error: string };

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)) ? Number(v) : undefined);

/** Per-100 g values in the shape nutritionScore() wants; null if the core values are missing. */
export function parseNutriments(n: Raw | undefined, ingredientsTextLower = ''): Nutriments | null {
  if (!n) return null;
  let energyKj = num(n['energy-kj_100g']);
  if (energyKj === undefined) {
    const kcal = num(n['energy-kcal_100g']);
    if (kcal !== undefined) energyKj = kcal * 4.184;
    else if (n['energy_unit'] === 'kJ' || n['energy_unit'] === undefined) energyKj = num(n['energy_100g']);
  }
  const sodium = num(n['sodium_100g']);
  const salt = num(n['salt_100g']) ?? (sodium !== undefined ? sodium * 2.5 : undefined);
  const sugars = num(n['sugars_100g']);
  const satFat = num(n['saturated-fat_100g']);
  const protein = num(n['proteins_100g']);
  if (energyKj === undefined || sugars === undefined || satFat === undefined || salt === undefined) return null;
  const fvl =
    num(n['fruits-vegetables-legumes-estimate-from-ingredients_100g']) ??
    num(n['fruits-vegetables-nuts-estimate-from-ingredients_100g']);
  return {
    energy_kj: energyKj, sugars, saturated_fat: satFat, salt, protein: protein ?? 0,
    ...(num(n['fat_100g']) !== undefined && { fat: num(n['fat_100g']) }),
    ...(num(n['carbohydrates_100g']) !== undefined && { carbs: num(n['carbohydrates_100g']) }),
    ...(num(n['fiber_100g']) !== undefined && { fibre: num(n['fiber_100g']) }),
    ...(fvl !== undefined && { fvl_percent: fvl }),
    ...(/\b(aspartame|sucralose|acesulfame|saccharin|stevia|steviol|e95\d|e96\d)\b/.test(ingredientsTextLower) && { sweeteners: true }),
  };
}

// categories_tags already lists every parent category, so an exact match is enough.
const has = (tags: string[], ...needles: string[]) => needles.some((n) => tags.includes(n));

/** Which Nutri-Score (2023) rule set applies. */
export function foodCategoryFor(tags: string[]): FoodCategory | null {
  if (has(tags, 'en:alcoholic-beverages')) return null;
  if (has(tags, 'en:waters', 'en:mineral-waters', 'en:spring-waters') && !has(tags, 'en:flavored-waters', 'en:sweetened-beverages')) return 'water';
  // 2023 update: milk and plant-based drinks use the drink rules.
  if (has(tags, 'en:beverages', 'en:milks', 'en:plant-based-milk-alternatives')) return 'drink';
  if (has(tags, 'en:cheeses')) return 'cheese';
  if (has(tags, 'en:fats', 'en:vegetable-oils', 'en:olive-oils', 'en:butters', 'en:margarines', 'en:nuts', 'en:seeds', 'en:nut-butters')) return 'fats';
  if (has(tags, 'en:beef', 'en:pork', 'en:lamb-meat', 'en:veal', 'en:red-meats', 'en:sausages', 'en:hams')) return 'red_meat';
  return 'general';
}

const RINSE_OFF = ['shampoos', 'conditioners', 'shower-gels', 'body-washes', 'soaps', 'hand-soaps', 'liquid-soaps', 'toothpastes', 'face-cleansers', 'cleansers', 'bath', 'hair-masks', 'shaving-creams', 'mouthwashes'];

export function guessUseType(type: ProductType, tags: string[]): { useType: UseType; guessed: boolean } {
  if (type === 'food') return { useType: 'ingested', guessed: false };
  const rinse = tags.some((t) => RINSE_OFF.some((r) => t.endsWith(`:${r}`) || t.includes(`-${r}`)));
  return { useType: rinse ? 'rinse-off' : 'leave-on', guessed: !rinse };
}

export function parseOffResponse(json: Raw, barcode: string): LookupResult {
  const product = json.product as Raw | undefined;
  if (json.status === 'failure' || !product) return { status: 'not_found' };
  const rawType = str(product.product_type);
  const productType: ProductType = rawType === 'beauty' ? 'beauty' : 'food';
  const tags = Array.isArray(product.categories_tags) ? (product.categories_tags as string[]) : [];
  const langs: [string, unknown][] = [['en', product.ingredients_text_en], ['fr', product.ingredients_text_fr], ['', product.ingredients_text]];
  const picked = langs.find(([, v]) => str(v));
  const ingredientsText = picked ? str(picked[1])! : null;
  const { useType, guessed } = guessUseType(productType, tags);
  const lm = num(product.last_modified_t);
  return {
    status: 'found',
    product: {
      barcode,
      name: str(product.product_name_en) ?? str(product.product_name) ?? str(product.product_name_fr) ?? 'Unnamed product',
      brand: str(product.brands)?.split(',')[0].trim(),
      productType,
      ingredientsText,
      ...(picked?.[0] && { ingredientsLang: picked[0] }),
      nutriments: productType === 'food' ? parseNutriments(product.nutriments as Raw | undefined, (ingredientsText ?? '').toLowerCase()) : null,
      foodCategory: productType === 'food' ? foodCategoryFor(tags) : null,
      novaGroup: num(product.nova_group),
      nutriscoreGrade: str(product.nutriscore_grade),
      categories: tags,
      useType,
      useTypeGuessed: guessed,
      ...(lm !== undefined && { lastModified: new Date(lm * 1000).toISOString() }),
      source: rawType === 'beauty' ? 'OBF' : rawType === 'petfood' ? 'OPFF' : rawType === 'product' ? 'OPF' : 'OFF',
    },
  };
}

/** One request; follows the redirect to OBF for beauty products. */
export async function lookupBarcode(barcode: string, fetchImpl: typeof fetch = fetch): Promise<LookupResult> {
  const url = `https://world.openfoodfacts.org/api/v3/product/${barcode}?product_type=all&fields=${FIELDS}`;
  try {
    const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT } });
    if (res.status === 404) return { status: 'not_found' };
    if (!res.ok) return { status: 'offline', error: `HTTP ${res.status}` };
    return parseOffResponse((await res.json()) as Raw, barcode);
  } catch (e) {
    return { status: 'offline', error: (e as Error).message };
  }
}
