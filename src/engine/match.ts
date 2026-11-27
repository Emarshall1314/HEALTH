// Resolve parsed items to ingredients: exact synonym -> E/CI number -> CAS -> fuzzy.
import { extractCas, extractCI, extractENumber, normalizeName } from './normalize';
import { defaultRubric, type Rubric } from './rubric';
import type { IngredientStore, MatchResult, ParsedItem } from './types';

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

export function matchOne(item: ParsedItem, store: IngredientStore, rubric: Rubric = defaultRubric): MatchResult {
  const children = item.children.map((c) => matchOne(c, store, rubric));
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

  let best: { id: string; sim: number } | undefined;
  for (const syn of store.fuzzyCandidates(key)) {
    const sim = trigramSimilarity(key, syn.text_normalized);
    if (!best || sim > best.sim) best = { id: syn.ingredient_id, sim };
  }
  if (best) {
    const ing = store.getIngredient(best.id);
    if (ing && best.sim >= rubric.matching.fuzzy_threshold) {
      return { ...base, ingredient: ing, method: 'fuzzy', similarity: best.sim };
    }
    if (ing && best.sim >= rubric.matching.fuzzy_candidate_floor) {
      return { ...base, uncertain: { candidate: ing, similarity: best.sim } };
    }
  }
  return base;
}

export function match(items: ParsedItem[], store: IngredientStore, rubric: Rubric = defaultRubric): MatchResult[] {
  return items.map((i) => matchOne(i, store, rubric));
}
