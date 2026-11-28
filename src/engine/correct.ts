// Fixing what labels and OCR do to ingredient names. Pure functions.
//  - form words: "instant oats", "stone-ground wholegrain flour" -> "oats", "flour"
//  - OCR slips inside words: "phenoxyethan0l" -> "phenoxyethanol", "rn" read for "m"
//  - spelling: each word checked against the words in the ingredient database ("alchohol" -> "alcohol")

/** Words that describe form, processing or marketing, not what the substance is. */
export const FORM_WORDS = [
  'instant', 'quick', 'quick cooking', 'quick-cooking', 'rolled', 'steel cut', 'steel-cut', 'old fashioned', 'old-fashioned',
  'whole grain', 'wholegrain', 'whole', 'stone ground', 'stone-ground', 'sprouted', 'flaked', 'cracked', 'pearled',
  'roasted', 'dry roasted', 'toasted', 'cooked', 'baked', 'dried', 'sun dried', 'sun-dried', 'freeze dried', 'freeze-dried', 'dehydrated',
  'pasteurised', 'pasteurized', 'homogenised', 'homogenized', 'cultured', 'fresh', 'frozen', 'raw', 'pure', 'squeezed',
  'distilled', 'filtered', 'purified', 'ground', 'powdered', 'granulated', 'chopped', 'sliced', 'diced', 'minced', 'crushed', 'shredded', 'grated',
  'unbleached', 'bleached', 'enriched', 'fortified', 'refined', 'unrefined', 'cold pressed', 'cold-pressed', 'expeller pressed', 'expeller-pressed',
  'extra virgin', 'virgin', 'natural', 'organic', 'certified organic', 'fair trade', 'fairtrade', 'non-gmo', 'non gmo', 'unsweetened', 'unsalted',
  'saponified', 'premium', 'fine', 'coarse', 'reconstituted', 'concentrated', 'plain', 'original', 'regular', 'classic', 'simple', 'traditional', 'old fashion',
];
const FORM_RE = new RegExp(`\\b(${[...FORM_WORDS].sort((a, b) => b.length - a.length).map((w) => w.replace(/[-]/g, '[- ]?')).join('|')})\\b`, 'g');

/** Names of finished products (as opposed to raw ingredients). "Instant oats" are oats; "instant oatmeal" is a product. */
export const FINISHED_PRODUCT = /\b(oatmeal|porridge|noodles?|ramen|coffee|tea|soups?|broth|stock|bouillon|pudding|custard|cereals?|granola|muesli|mix(es)?|sauces?|dressings?|gravy|drinks?|beverages?|juices?|desserts?|bars?|cookies?|biscuits?|crackers?|breads?|cakes?|pastr(y|ies)|dough|batter|candy|candies|jams?|jell(y|ies)|spreads?|seasonings?|smoothies?|shakes?|meals?|dinners?|entrees?|pizzas?|pies?|muffins?|pancakes?|waffles?|chips|crisps)$/;

/** Words that don't change what a finished product is (they may still be dropped for one). */
const BENIGN_WORDS = ['plain', 'original', 'regular', 'classic', 'simple', 'traditional', 'old fashion', 'old fashioned', 'old-fashioned', 'organic', 'certified organic',
  'natural', 'pure', 'premium', 'fair trade', 'fairtrade', 'non-gmo', 'non gmo', 'unsweetened', 'unsalted', 'whole grain', 'wholegrain', 'whole',
  'fresh', 'freshly squeezed', 'squeezed', 'cold pressed', 'cold-pressed'];
const BENIGN_RE = new RegExp(`\\b(${[...BENIGN_WORDS].sort((a, b) => b.length - a.length).map((w) => w.replace(/[-]/g, '[- ]?')).join('|')})\\b`, 'g');

export const isFinishedProduct = (name: string) => FINISHED_PRODUCT.test(name.trim());

/**
 * Drop form words. For a finished product only harmless words go ("plain oatmeal" -> "oatmeal");
 * words that change the product stay ("instant oatmeal" is not plain oatmeal).
 */
export function stripFormWords(name: string): string {
  const re = isFinishedProduct(name) ? BENIGN_RE : FORM_RE;
  return name.replace(re, ' ').replace(/\s+/g, ' ').trim();
}

/** Typical OCR confusions inside a word made of letters. Digits in names like "PEG-40" are left alone. */
export function ocrFixes(name: string): string[] {
  const out = new Set<string>();
  const fixDigits = name.replace(/[a-z]+[015][a-z0-9]*|[015][a-z]{2,}/g, (w) => (/[a-z]{2}/.test(w) ? w.replace(/0/g, 'o').replace(/1/g, 'l').replace(/5/g, 's') : w));
  if (fixDigits !== name) out.add(fixDigits);
  const pairs: [RegExp, string][] = [[/rn/g, 'm'], [/vv/g, 'w'], [/cl/g, 'd'], [/ii/g, 'u'], [/\bl(?=[aeiou])/g, 'i']];
  for (const base of [name, fixDigits]) {
    for (const [re, rep] of pairs) {
      const v = base.replace(re, rep);
      if (v !== base) out.add(v);
    }
  }
  out.delete(name);
  return [...out];
}

/** Optimal string alignment distance (Damerau-Levenshtein with adjacent swaps), stopping early above `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

export interface SpellOptions { minWordLength: number; longWordLength: number; maxEditsShort: number; maxEditsLong: number }

/** Index of known words by length, built once per vocabulary. */
export class WordIndex {
  private byLen = new Map<number, string[]>();
  constructor(readonly words: Set<string>) {
    for (const w of words) {
      if (!this.byLen.has(w.length)) this.byLen.set(w.length, []);
      this.byLen.get(w.length)!.push(w);
    }
  }
  private cache = new Map<string, string[]>();
  /** The closest known words within the allowed edits (several if tied), or [] if none. */
  closest(word: string, opts: SpellOptions): string[] {
    if (this.words.has(word) || word.length < opts.minWordLength || /\d/.test(word)) return [];
    const key = `${word}|${opts.maxEditsShort}|${opts.maxEditsLong}|${opts.longWordLength}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const found = this.closestUncached(word, opts);
    if (this.cache.size > 5000) this.cache.clear();
    this.cache.set(key, found);
    return found;
  }
  private closestUncached(word: string, opts: SpellOptions): string[] {
    const max = word.length >= opts.longWordLength ? opts.maxEditsLong : opts.maxEditsShort;
    let best: string[] = [];
    let bestD = max + 1;
    for (let len = word.length - max; len <= word.length + max; len++) {
      for (const w of this.byLen.get(len) ?? []) {
        const dist = editDistance(word, w, max);
        if (dist < bestD) { best = [w]; bestD = dist; } else if (dist === bestD && dist <= max) best.push(w);
      }
    }
    return best.slice(0, 4);
  }
  /** Spelling-corrected versions of a name (one per combination of tied corrections, at most 8). */
  corrections(name: string, opts: SpellOptions): string[] {
    let outs = [''];
    let changed = false;
    for (const part of name.split(/([a-z]+)/)) {
      const opts2 = /^[a-z]+$/.test(part) ? this.closest(part, opts) : [];
      if (opts2.length) changed = true;
      const choices = opts2.length ? opts2 : [part];
      outs = outs.flatMap((o) => choices.map((c) => o + c)).slice(0, 8);
    }
    return changed ? outs : [];
  }
}

/** Every shorter name made by dropping leading words ("malted barley flour" -> "barley flour", "flour"). */
export function headNouns(name: string): string[] {
  const words = name.split(' ');
  const out: string[] = [];
  for (let i = 1; i < words.length; i++) out.push(words.slice(i).join(' '));
  return out;
}
