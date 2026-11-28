// Resolve parsed items to ingredients: exact synonym -> E/CI number -> CAS -> fuzzy.
import { FORM_WORDS, headNouns, isFinishedProduct, ocrFixes, stripFormWords, WordIndex, type SpellOptions } from './correct';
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

/** Name variants to try for an exact hit after the literal name fails. Most specific first. */
export function variants(key: string): string[] {
  const out: string[] = [];
  const push = (v: string) => {
    const t = v.replace(/\s+/g, ' ').trim();
    if (t.length >= 2 && t !== key && !out.includes(t)) out.push(t);
  };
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
  const children = item.children.map((c) => matchOne(c, store, rubric, budget));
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
  // Last resort, as a suggestion only: the name without its leading words ("malted barley flour" -> "barley flour").
  // (For "instant oatmeal" this offers "oatmeal" to confirm rather than matching it silently.)
  for (const h of [stripFormWords(key.replace(FORM_ONLY_RE, ' ')).trim(), ...headNouns(stripFormWords(key))].filter((h) => h && h !== key)) {
    const hit = store.findExact(h) ?? store.findExact(variants(h)[0] ?? '');
    if (hit) return { ...base, uncertain: { candidate: hit, similarity: trigramSimilarity(key, h) } };
  }
  return base;
}

export function match(items: ParsedItem[], store: IngredientStore, rubric: Rubric = defaultRubric): MatchResult[] {
  const budget = spellBudget(rubric);
  return items.map((i) => matchOne(i, store, rubric, budget));
}
