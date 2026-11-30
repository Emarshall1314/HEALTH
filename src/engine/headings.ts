// "Ingredients" in the languages printed on labels sold in Europe and North America, for every place that looks for
// the start of a list (finding it in a photo, parsing, splitting a label into languages). Pure.

/** Lowercase, accents off, same length (for precomposed text), so a match index still points into the original. */
export const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC').toLowerCase();

/** The heading words, accent-free and lowercase (Polish ł has no accent form, so both spellings). */
export const INGREDIENT_WORDS = [
  'ingredients?', 'ingredientes', 'ingredienti', 'ingrediente', 'ingredienten', 'ingrediens', 'ingredienser',
  'ingrediencie', 'zutaten', 'inci', 'composition', 'sk[lł]adniki', 'slozeni', 'zlozenie', 'sastojci', 'sestavine',
  'osszetevok', 'ainesosat', 'innihald', 'koostisosad', 'sudedamosios dalys', 'sastavdalas', 'συστατικα', 'состав',
  'съставки', 'склад',
].join('|');

const L = '\\p{L}';
/** A heading word anywhere, in folded text. */
export const INGREDIENT_WORD = new RegExp(`(?<!${L})(?:${INGREDIENT_WORDS})(?!${L})`, 'u');
/**
 * The heading where a list starts, in folded text. Health Canada's natural health products and drugs split it in two:
 * "Medicinal ingredient: Menthol 2.0 mg. Non-medicinal ingredients (alphabetical): ..." ("Ingrédient médicinal :" /
 * "Ingrédients non médicinaux :"), like US Drug Facts' "Active / Inactive ingredients". The second part continues the
 * same list (SECOND_PART), so it never starts a list.
 */
export const HEADING = `(?<!${L})(?<!non[- ]?)(?<!(?:non[- ]?medicinal|inactive|other)\\s)(?:(?:medicinal|active)\\s+)?(?:${INGREDIENT_WORDS})(?:\\s+(?:medicinal|medicinaux|actifs?))?`;
/** A heading followed by a colon, in folded text: where each language's list starts. */
export const INGREDIENT_HEADING_COLON = new RegExp(`${HEADING}\\s*:`, 'gu');
/** The second part of a two-part list ("Non-medicinal ingredients (alphabetical):", "Inactive ingredients:"), in folded text. */
export const SECOND_PART = /(?<!\p{L})(?:(?:non[- ]?medicinal|inactive|other) ingredients?|ingredients? non[- ]?medicinaux)(?:\s*\([^)]{0,30}\))?\s*:/gu;

/** Labels in several languages repeat the heading; each section (from its heading on), or [] for one language. */
export function languageSections(text: string): string[] {
  const starts = [...fold(text).matchAll(INGREDIENT_HEADING_COLON)].map((m) => m.index!);
  if (starts.length < 2) return [];
  return starts.map((s, i) => text.slice(s, starts[i + 1] ?? text.length).trim());
}
