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

// Preparation words that don't change what the substance is.
const PREP = /\b(roasted|toasted|cooked|dried|dehydrated|pasteuri[sz]ed|cultured|fresh|raw|pure|squeezed|distilled|ground|chopped|sliced|diced|minced|crushed|whole|unbleached|bleached|enriched|refined|unrefined|cold[- ]pressed|virgin|extra virgin|natural)\b/g;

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
    const bare = p.replace(PREP, ' ');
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

  for (const v of variants(key)) {
    const hit = store.findExact(v);
    if (hit) return { ...base, ingredient: hit, method: 'variant', matchedAs: v };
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
    if (ing && best.sim >= rubric.matching.fuzzy_candidate_floor) {
      return { ...base, uncertain: { candidate: ing, similarity: best.sim } };
    }
  }
  return base;
}

export function match(items: ParsedItem[], store: IngredientStore, rubric: Rubric = defaultRubric): MatchResult[] {
  return items.map((i) => matchOne(i, store, rubric));
}
