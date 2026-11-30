// Resolve parsed items to ingredients: exact synonym -> E/CI number -> CAS -> fuzzy.
import { editDistance, FORM_WORDS, headNouns, isFinishedProduct, ocrFixes, stripFormWords, WordIndex, type SpellOptions } from './correct';
import { extractCas, extractCI, extractENumber, normalizeName } from './normalize';
import { defaultRubric, type Rubric } from './rubric';
import type { Ingredient, IngredientStore, MatchResult, ParsedItem } from './types';

/** Every form word, for building the suggestion when a finished product kept its product-changing words. */
const FORM_ONLY_RE = new RegExp(`\\b(${[...FORM_WORDS].sort((a, b) => b.length - a.length).map((w) => w.replace(/[-]/g, '[- ]?')).join('|')})\\b`, 'g');

/** pg_trgm-style trigrams: each word padded with two spaces in front and one behind. */
export function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (const word of s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) {
    const w = `  ${word} `;
    for (let i = 0; i + 3 <= w.length; i++) out.add(w.slice(i, i + 3));
  }
  return out;
}

/** Jaccard similarity of trigram sets, 0..1 (same definition as pg_trgm similarity()). */
export function trigramSimilarity(a: string, b: string): number {
  const ta = trigrams(a);
  const tb = trigrams(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / (ta.size + tb.size - shared);
}


function singular(word: string): string {
  if (word.length <= 3 || /(ss|us|is|ous)$/.test(word)) return word;
  if (word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (/(oes|ches|shes|xes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s')) return word.slice(0, -1);
  return word;
}

/**
 * US/Canadian certified colours, however the label writes them: "FD&C Blue No. 1", "FD&C Red #40", "AD&C Bleu nº 1"
 * (Canada's French labels), "FD & C Yellow No.5 Lake". Every spelling the database might hold, English colour first.
 */
const FDC = /^(fd|ad) ?& ?c (blue|bleu|red|rouge|yellow|jaune|green|vert) ?(?:no\.? ?|n[°º] ?|#)?(\d+)( .+)?$/;
const FDC_COLOUR: Record<string, string> = { blue: 'blue', bleu: 'blue', red: 'red', rouge: 'red', yellow: 'yellow', jaune: 'yellow', green: 'green', vert: 'green' };
const FDC_FRENCH: Record<string, string> = { blue: 'bleu', red: 'rouge', yellow: 'jaune', green: 'vert' };
function fdcSpellings(key: string): string[] {
  const m = FDC.exec(key);
  if (!m) return [];
  const en = FDC_COLOUR[m[2]];
  const n = m[3];
  const rest = m[4] ?? '';
  const forms = [`fd&c ${en} ${n}`, `fd&c ${en} no. ${n}`, `fd&c ${en} no ${n}`, `fd&c ${en} no.${n}`, `fd&c ${en} no${n}`, `fd&c ${en} #${n}`, `fd&c ${FDC_FRENCH[en]} ${n}`];
  return rest ? [...forms.map((f) => f + rest), ...forms] : forms;
}

/** Name variants to try for an exact hit after the literal name fails. Most specific first. */
export function variants(key: string): string[] {
  const out: string[] = [];
  const push = (v: string) => {
    const t = v.replace(/\s+/g, ' ').trim();
    if (t.length >= 2 && t !== key && !out.includes(t)) out.push(t);
  };
  for (const f of fdcSpellings(key)) push(f);
  const parts = key.includes('/') ? key.split('/').map((p) => p.trim()) : [key];
  for (const p of parts) {
    push(p);
    const sing = p.split(' ').map(singular).join(' ');
    push(sing);
    const bare = stripFormWords(p);
    push(bare);
    push(bare.split(' ').map(singular).join(' '));
  }
  return out;
}

/** Numbers in a name identify the substance (PEG-40 vs PEG-60, tripeptide-1 vs -38). */
function sameNumbers(a: string, b: string): boolean {
  const nums = (s: string) => (s.match(/\d+/g) ?? []).sort().join(',');
  return nums(a) === nums(b);
}

const indexes = new WeakMap<IngredientStore, WordIndex>();
function wordIndex(store: IngredientStore): WordIndex {
  let idx = indexes.get(store);
  if (!idx) { idx = new WordIndex(store.vocabulary()); indexes.set(store, idx); }
  return idx;
}

/** Spelling attempts left for one list (shared by its items). */
export interface MatchBudget { spell: number }

// A rubric delivered by an older update may not have the budget yet: use the built-in one then.
const spellBudget = (rubric: Rubric): MatchBudget => ({ spell: rubric.matching.spell_budget_per_list ?? defaultRubric.matching.spell_budget_per_list });

export function matchOne(item: ParsedItem, store: IngredientStore, rubric: Rubric = defaultRubric, budget: MatchBudget = spellBudget(rubric)): MatchResult {
  const children = matchList(item.children, store, rubric, budget);
  const key = normalizeName(item.name);
  const base = { item, children };

  const exact = store.findExact(key);
  if (exact) return { ...base, ingredient: exact, method: 'exact' };

  const e = extractENumber(key);
  if (e) {
    const hit = store.findByENumber(e);
    if (hit) return { ...base, ingredient: hit, method: 'e-number' };
  }
  const ci = extractCI(key);
  if (ci) {
    const hit = store.findByCI(ci);
    if (hit) return { ...base, ingredient: hit, method: 'ci-number' };
  }
  const cas = extractCas(key);
  if (cas) {
    const hit = store.findByCas(cas);
    if (hit) return { ...base, ingredient: hit, method: 'cas' };
  }

  for (const v of variants(key)) {
    const hit = store.findExact(v);
    if (hit) return { ...base, ingredient: hit, method: 'variant', matchedAs: v };
  }

  // OCR slips, then spelling, each followed by the same variant rules.
  const spell: SpellOptions = {
    minWordLength: rubric.matching.spell_min_word_length, longWordLength: rubric.matching.spell_long_word_length,
    maxEditsShort: rubric.matching.spell_max_edits_short, maxEditsLong: rubric.matching.spell_max_edits_long,
  };
  const index = wordIndex(store);
  const ocr = ocrFixes(key);
  const spelled = budget.spell-- > 0 ? [key, ...ocr].flatMap((c) => index.corrections(c, spell).map((fixed) => ({ from: c, fixed }))) : [];
  const tries = [...ocr.map((c) => ({ from: c, fixed: c })), ...spelled];
  const hits = new Map<string, { ing: Ingredient; as: string }>();
  for (const t of tries) {
    for (const v of [t.fixed, ...variants(t.fixed)]) {
      const hit = store.findExact(v);
      // Numbers are compared after the OCR fix, so "alcoho1" -> "alcohol" passes but PEG-40 never becomes PEG-60.
      if (hit && sameNumbers(t.from, v)) { if (!hits.has(hit.id)) hits.set(hit.id, { ing: hit, as: v }); break; }
    }
    if (hits.size && ocr.includes(t.fixed)) break; // a plain OCR fix that matched wins
  }
  if (hits.size === 1) {
    const [{ ing, as }] = hits.values();
    return { ...base, ingredient: ing, method: 'corrected', matchedAs: as };
  }

  let best: { id: string; sim: number; text: string } | undefined;
  for (const syn of store.fuzzyCandidates(key)) {
    const sim = trigramSimilarity(key, syn.text_normalized);
    if (!best || sim > best.sim) best = { id: syn.ingredient_id, sim, text: syn.text_normalized };
  }
  if (best) {
    const ing = store.getIngredient(best.id);
    if (ing && best.sim >= rubric.matching.fuzzy_threshold && sameNumbers(key, best.text)) {
      return { ...base, ingredient: ing, method: 'fuzzy', similarity: best.sim, matchedAs: best.text };
    }
    // Never suggest an ingredient in place of a finished product ("oatmeal cookies" is not "oatmeal").
    const lastWord = key.split(' ').pop() ?? '';
    const swapsProduct = isFinishedProduct(lastWord) && !best.text.split(' ').includes(lastWord);
    if (ing && best.sim >= rubric.matching.fuzzy_candidate_floor && !swapsProduct) {
      return { ...base, uncertain: { candidate: ing, similarity: best.sim } };
    }
  }
  // Words cut off at the edge of a photo of a curved tube: "bcerin" (glycerin), "dyza sativa starch" (oryza...).
  if (budget.spell-- > 0) {
    const guess = edgeClipGuess(key, store);
    if (guess) return { ...base, uncertain: { candidate: guess.ing, similarity: trigramSimilarity(key, guess.as) } };
  }
  // Last resort, as a suggestion only: the name without its leading words ("malted barley flour" -> "barley flour").
  // (For "instant oatmeal" this offers "oatmeal" to confirm rather than matching it silently.)
  for (const h of [stripFormWords(key.replace(FORM_ONLY_RE, ' ')).trim(), ...headNouns(stripFormWords(key))].filter((h) => h && h !== key)) {
    const hit = store.findExact(h) ?? store.findExact(variants(h)[0] ?? '');
    if (hit) return { ...base, uncertain: { candidate: hit, similarity: trigramSimilarity(key, h) } };
  }
  return base;
}

/**
 * A suggestion (never a silent match) for a name whose first letters, or a stray fragment before it, were lost at
 * the edge of the photo: complete the first word from the end of a known word (one slip allowed), and only accept
 * it when the completed name is a known ingredient and the completion is unique among those losing the fewest letters.
 */
export function edgeClipGuess(key: string, store: IngredientStore): { ing: Ingredient; as: string } | null {
  const words = key.split(' ').filter(Boolean);
  const starts = words.length > 1 && words[0].length <= 3 ? [words, words.slice(1)] : [words];
  const vocab = [...store.vocabulary()];
  for (const ws of starts) {
    const [first, ...rest] = ws;
    if (!first || first.length < 3) continue;
    // By how many letters were lost: the fewest is the likeliest ("bcerin": glycerin, not diglycerin).
    const byLost = new Map<number, Map<string, { ing: Ingredient; as: string }>>();
    for (const v of vocab) {
      if (v.length <= first.length || v.length > first.length + 4) continue;
      const tail = v.slice(v.length - first.length);
      if (tail !== first && (first.length < 5 || editDistance(first, tail, 1) > 1)) continue;
      const name = [v, ...rest].join(' ');
      const ing = store.findExact(name);
      if (!ing) continue;
      const lost = v.length - first.length;
      const found = byLost.get(lost) ?? new Map<string, { ing: Ingredient; as: string }>();
      found.set(ing.id, { ing, as: name });
      byLost.set(lost, found);
    }
    const fewest = [...byLost.keys()].sort((a, b) => a - b)[0];
    if (fewest !== undefined && byLost.get(fewest)!.size === 1) return [...byLost.get(fewest)!.values()][0];
  }
  return null;
}

/** Salt and other prefix words that begin a separate chemical name. */
const SALT_PREFIX = /^(sodium|potassium|calcium|magnesium|ammonium|zinc|disodium|trisodium|tetrasodium|dipotassium|tripotassium|aluminum|aluminium|peg|ppg)$/;
/**
 * Words that finish (or start) a longer name rather than stand alone: "cherry juice concentrate", "corn masa flour",
 * "brown sugar syrup", "beef bone extract". And joining words ("or" is also French for gold). Never a one-word piece.
 */
const NOT_ALONE = /^(concentrate|concentrated|extract|extracts|puree|juice|juices|syrup|flour|meal|butter|broth|stock|fibre|fiber|powder|oil|oils|fat|fats|bran|bone|paste|sauce|solids|protein|proteins|starch|seed|seeds|masa|cider|leaf|leaves|root|peel|zest|pulp|flakes|chips|pieces|bits|natural|organic|dried|whole|raw|plain|pure|color|colour|colors|colours|preservative|preservatives|emulsifier|antioxidant|stabilizer|stabiliser|thickener|flavor|flavour|flavors|flavours|huile|huiles|aceite|aceites|olio|oel|öl|farine|harina|farina|mehl|poudre|polvo|pulver|extrait|extracto|estratto|jus|zumo|succo|saft|sirop|jarabe|sciroppo|sirup|graisse|grasa|grasso|fett|amidon|almidon|amido|starke|beurre|mantequilla|burro|lait|leche|latte|milch|or|and|et|ou|y|o|e|de|di|du|des|del|la|le|les|al|a|in|con|avec|mit|und|oder|en|with|of|and\/or|et\/ou|sodium|potassium|calcium|magnesium|ammonium|aluminum|aluminium|zinc|ferric|ferrous|sulfate|sulphate|phosphate|chloride|carbonate|bicarbonate|citrate|lactate|oxide|hydroxide|nitrate|nitrite|benzoate|sorbate|propionate|acetate|gluconate|stearate|silicate|alginate|caseinate|glutamate)$/;
const JOINER = /^(or|and|et|ou|y|o|und|oder|and\/or|et\/ou|with|of)$/;

/**
 * A long run with no separators ("aqua sodium laureth sulfate g din cocamidopropyl betaine ..."): the reader dropped
 * the dots between the names and misread a word or two. Take out the known names (as many words as possible) and
 * leave each leftover stretch as one unknown piece (glue words like "and" are dropped). Only for 6+ words, mostly (60%)
 * covered by known names.
 */
/** Glue and describing words: a leftover made only of these is dropped, not kept as an unknown ingredient. */
const GLUE = /^(and|or|&|\+|-|et|ou|y|o|e|und|oder|de|di|du|des|del|la|le|les|al|a|in|on|with|of|from|for|to|con|avec|mit|en|aux|the|modified|hydrogenated|partially|fully|cooked|crisped|ground|smoked|clarified|naturally|brewed|dried|dehydrated|roasted|toasted|organic|natural|pure|fresh|whole|raw|high|oleic|sufficient|reconstitute|reconstituted|added|contains?|less|than|percent|%|\d+%?)$/;

function partial(words: string[], known: (seg: string) => boolean): { segs: string[]; unknown: number } | null {
  if (words.length < 6 || words.some((w) => /[(),:;]/.test(w))) return null;
  type Cell = { covered: number; pieces: { text: string; known: boolean }[] };
  const best: (Cell | null)[] = [{ covered: 0, pieces: [] }, ...words.map(() => null)];
  const better = (a: Cell, b: Cell | null) => !b || a.covered > b.covered || (a.covered === b.covered && a.pieces.length < b.pieces.length);
  for (let end = 1; end <= words.length; end++) {
    for (let start = Math.max(0, end - 6); start < end; start++) {
      const prev = best[start];
      if (!prev) continue;
      const seg = words.slice(start, end).join(' ');
      const single = end - start === 1;
      if (!(single ? !NOT_ALONE.test(seg) : !JOINER.test(words[start]) && !JOINER.test(words[end - 1])) || !known(seg)) continue;
      const next = { covered: prev.covered + end - start, pieces: [...prev.pieces, { text: seg, known: true }] };
      if (better(next, best[end])) best[end] = next;
    }
    // Or this word is left over: it joins the unknown stretch before it.
    const prev = best[end - 1]!;
    const last = prev.pieces[prev.pieces.length - 1];
    const skip = { covered: prev.covered, pieces: last && !last.known ? [...prev.pieces.slice(0, -1), { text: `${last.text} ${words[end - 1]}`, known: false }] : [...prev.pieces, { text: words[end - 1], known: false }] };
    if (better(skip, best[end])) best[end] = skip;
  }
  const r = best[words.length]!;
  const pieces = r.pieces.filter((x) => x.known || !x.text.split(' ').every((w) => GLUE.test(w)));
  const knownPieces = pieces.filter((x) => x.known).length;
  if (knownPieces < 2 || r.covered < 0.6 * words.length) return null;
  return { segs: pieces.map((x) => x.text), unknown: pieces.length - knownPieces };
}

/**
 * Crowd-entered lists sometimes miss a comma: "tetrasodium etidronate tetrasodium edta" is two ingredients.
 * If an unrecognised name splits into known ingredients (each found exactly), use the parts. One part may be
 * unknown when it looks like the start of a separate chemical name (a salt word plus at least one more word),
 * as long as the known parts are at least two words: so "organic cane sugar syrup" is never cut up.
 */
/**
 * Label words the reader ran into a list ("sodium bisulfite contains: sulfites", "/ingredients spring water"): a place
 * to split, then dropped. (They used to split only because the database wrongly held them as ingredients.)
 */
const LABEL_WORD = /^\/?(?:contains?|contient|ingredients?|ingredientes|ingredienti|zutaten|allergens?|inci):?$/;

export function splitRunTogether(item: ParsedItem, store: IngredientStore, opts: { allKnown?: boolean } = {}): ParsedItem[] | null {
  // A bracket the parser left in the name ("parfum (fragrance)") is a gloss: drop it.
  const words = normalizeName(item.name.replace(/\([^()]*\)/g, ' ')).split(' ').filter(Boolean);
  // Brackets in the middle ("aqua (water) sodium laureth sulfate glycerin parfum (fragrance)"): each belongs to the
  // piece just before it, so a split must end a piece right there. Each must hold one name (one child).
  const glossAt: number[] = [];
  if (item.children.length) {
    const groups = [...item.raw.matchAll(/\(([^()]*)\)/g)].filter((g) => !item.name.includes(g[0]));
    if (groups.length !== item.children.length || groups.some((g) => /[,;]/.test(g[1])) || /\([^)]*\(/.test(item.raw)) return null;
    for (const g of groups) {
      const before = normalizeName(item.raw.slice(0, g.index).replace(/\([^()]*\)/g, ' ')).split(' ').filter(Boolean);
      if (!before.length || before.join(' ') !== words.slice(0, before.length).join(' ')) return null;
      glossAt.push(before.length);
    }
  }
  if (words.length < 3 || words.length > 80) return null; // a whole list whose dots or bullets the reader dropped can be long
  const known = (seg: string) => LABEL_WORD.test(seg) || !!store.findExact(seg) || !!store.findExact(normalizeName(seg)) || variants(seg).some((v) => !!store.findExact(v));
  type Path = { segs: string[]; unknown: number; single?: boolean };
  const cost = (p: Path) => p.segs.length + p.unknown * 3;
  const best: (Path | null)[] = [{ segs: [], unknown: 0 }, ...words.map(() => null)];
  for (let end = 1; end <= words.length; end++) {
    for (let start = Math.max(0, end - 6); start < end; start++) {
      const prev = best[start];
      if (!prev) continue;
      const seg = words.slice(start, end).join(' ');
      const single = end - start === 1;
      let next: Path | null = null;
      // A one-word piece ("pork salt dextrose") only when every piece is known, never next to an unknown one.
      if (single) { if (prev.unknown === 0 && !NOT_ALONE.test(seg) && known(seg)) next = { segs: [...prev.segs, seg], unknown: 0, single: true }; } else if (!JOINER.test(words[start]) && !JOINER.test(words[end - 1]) && known(seg)) next = { segs: [...prev.segs, seg], unknown: prev.unknown, single: prev.single };
      else if (!single && prev.unknown === 0 && !prev.single && SALT_PREFIX.test(words[start]) && !JOINER.test(words[end - 1]) && !(start === 0 && end === words.length)) next = { segs: [...prev.segs, seg], unknown: 1 };
      if (next && (!best[end] || cost(next) < cost(best[end]!))) best[end] = next;
    }
  }
  let path = best[words.length];
  if (!path || path.segs.length < 2 || path.segs.length === path.unknown || (path.single && path.unknown)) path = opts.allKnown ? null : partial(words, known);
  if (!path) return null;
  if (opts.allKnown && path.unknown) return null;
  let end = 0;
  const ends = path.segs.map((p) => (end += p.split(' ').length));
  if (glossAt.some((g) => !ends.includes(g))) return null;
  const pieces = path.segs.map((p, k) => ({ raw: p, name: p, ...(item.minor && { minor: true }), ...(item.shade && { shade: true }), children: item.children.filter((_, c) => glossAt[c] === ends[k]) }));
  const kept = pieces.filter((p) => !LABEL_WORD.test(p.name));
  return kept.length ? kept : null;
}

export function match(items: ParsedItem[], store: IngredientStore, rubric: Rubric = defaultRubric): MatchResult[] {
  return matchList(items, store, rubric, spellBudget(rubric));
}

/** One list (the top level, or what's in a bracket), with missing commas and alternatives sorted out. */
function matchList(items: ParsedItem[], store: IngredientStore, rubric: Rubric, budget: MatchBudget): MatchResult[] {
  return items.flatMap((i) => {
    const m = matchOne(i, store, rubric, budget);
    // A close-but-not-exact match can hide a missing comma ("tetrasodium etidronate tetrasodium edta" is close to
    // "tetrasodium etidronate"): when the name splits into ingredients that are all known exactly, the split wins.
    const approximate = m.method === 'fuzzy' || m.method === 'corrected';
    if (m.ingredient && !approximate) return [m];
    // "Kaolin or titanium dioxide", "calcium propionate and sodium propionate": when each is known, both count.
    const alternatives = i.children.length ? [] : normalizeName(i.name).split(/\s+(?:or|and\/or|ou|et\/ou|oder|o|and|&|et|und)\s+/).filter(Boolean);
    if (alternatives.length > 1) {
      // "soybean or canola oil": a one-word alternative shares the last one's head noun when that's a known name.
      const lastWords = alternatives[alternatives.length - 1].split(' ');
      const head = lastWords.length > 1 ? lastWords[lastWords.length - 1] : '';
      const named = alternatives.map((a, k) => (k < alternatives.length - 1 && head && !a.includes(' ') && store.findExact(`${a} ${head}`) ? `${a} ${head}` : a));
      // A label word read into the list ("contains or olive oil", from "contains 2% or less of") is dropped.
      const real = named.filter((a) => !LABEL_WORD.test(a));
      const alts = real.map((a) => matchOne({ ...i, raw: a, name: a, children: [] }, store, rubric, budget));
      if (alts.length && alts.every((a) => a.ingredient && a.method !== 'fuzzy')) return alts;
    }
    const parts = splitRunTogether(i, store, { allKnown: !!m.ingredient });
    return parts ? parts.map((p) => matchOne(p, store, rubric, budget)) : [m];
  });
}
