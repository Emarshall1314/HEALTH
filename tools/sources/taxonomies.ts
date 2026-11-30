// Step 1: pick the ingredients. Open Food Facts + Open Beauty Facts taxonomies (the full files: names and synonyms in
// every language), ranked by how many products use each ingredient: counted over the whole data export when
// tools/sources/exportCounts.ts has run (npm run seed:counts), else OFF/OBF facets or a sample of popular products.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { CACHE_DIR, fetchJson } from '../lib/fetch';
import { normalizeName } from '../../src/engine/normalize';
import { Seed, type SeedIngredient } from '../lib/model';
import { exportCounts, exportNames } from './exportCounts';

type Lang = Record<string, string>;
interface TaxEntry {
  vegan?: Lang; vegetarian?: Lang; allergens?: Lang;
  name?: Lang; parents?: string[]; wikidata?: Lang; e_number?: Lang; additives_classes?: Lang;
  ciqual_food_code?: Lang; efsa_evaluation?: Lang; cas?: Lang; inci_functions?: Lang; cosing?: Lang;
  synonyms?: Record<string, string[]>;
}
type Taxonomy = Record<string, TaxEntry>;
interface Facets { tags: { id: string; products: number; known?: number }[] }

export const OFF_SOURCE = 'https://world.openfoodfacts.org';
export const OBF_SOURCE = 'https://world.openbeautyfacts.org';

/** Languages of labels sold in Europe and North America ('xx' = names the same in every language). */
const KEEP_LANGS = ['en', 'fr', 'es', 'de', 'it', 'nl', 'pt', 'pl', 'cs', 'sk', 'hu', 'ro', 'bg', 'hr', 'sr', 'sl', 'el', 'sv', 'da',
  'fi', 'nb', 'no', 'is', 'et', 'lv', 'lt', 'mt', 'ca', 'ga', 'tr', 'ru', 'uk', 'xx'];
/** Beauty names used on at least this many products but missing from the taxonomy become entries of their own. */
const MIN_NEW_NAME_PRODUCTS = 10;
/**
 * Label text that the shoppers' lists picked up as an "ingredient" ("Caution", "Keep Out Of Reach Of Children",
 * "Inactive Ingredients Water", "FD&C"). Never an entry: on a label it would match a warning and score it.
 */
const LABEL_TEXT = /\b(ingredients?|ingredientes?|ingredienti|contains?|may contain|keep out|reach of children|external use|avoid contact|if in eyes|discontinue|cautions?|warnings?|directions|from farming|issus de|du total)\b|^(fd|ad|d) ?& ?c$/i;
const UNDISCLOSED = new Set([
  'en:flavouring', 'en:natural-flavouring', 'en:artificial-flavouring', 'en:natural-and-artificial-flavouring',
  'en:fragrance', 'en:parfum', 'en:perfume', 'en:aroma',
]);

export interface SelectionOptions { foodCount: number; beautyCount: number }

async function facets(base: string, pages: number): Promise<Map<string, number> | null> {
  const counts = new Map<string, number>();
  for (let p = 1; p <= pages; p++) {
    const url = p === 1 ? `${base}/facets/ingredients.json` : `${base}/facets/ingredients/${p}.json`;
    try {
      const f = await fetchJson<Facets>(url, { retries: 3, minDelayMs: 1200 });
      for (const t of f.tags) counts.set(t.id, (counts.get(t.id) ?? 0) + t.products);
    } catch (e) {
      console.warn(`  facets unavailable at ${url}: ${(e as Error).message}`);
      return p === 1 ? null : counts;
    }
  }
  return counts;
}

interface SearchPage { products: { ingredients_tags?: string[] }[] }

async function sampleCounts(base = OFF_SOURCE, file = 'off_sample_counts.json', plan: [string, number][] = [['&countries_tags=en:canada', 20], ['', 10]]): Promise<Map<string, number>> {
  const COUNTS_FILE = join(CACHE_DIR, file);
  // Reuse the last sample: OFF throttles repeat searches, and the ranking barely moves day to day.
  if (existsSync(COUNTS_FILE)) return new Map(Object.entries(JSON.parse(readFileSync(COUNTS_FILE, 'utf8'))));
  const counts = new Map<string, number>();
  for (const [filter, pages] of plan) {
    for (let p = 1; p <= pages; p++) {
      const url = `${base}/api/v2/search?fields=ingredients_tags&page_size=100&page=${p}&sort_by=unique_scans_n${filter}`;
      try {
        const res = await fetchJson<SearchPage>(url, { minDelayMs: 6500, retries: 3 });
        for (const prod of res.products) for (const t of new Set(prod.ingredients_tags ?? [])) counts.set(t, (counts.get(t) ?? 0) + 1);
      } catch (e) {
        console.warn(`  search page failed: ${(e as Error).message}`);
      }
    }
  }
  writeFileSync(COUNTS_FILE, JSON.stringify(Object.fromEntries(counts)));
  return counts;
}

// ---- dietary traits from the taxonomy hierarchy and fields ----
const ANCESTOR_TRAITS: Record<string, string[]> = {
  'en:meat': ['meat'], 'en:poultry': ['meat', 'poultry'], 'en:beef': ['meat', 'red-meat'], 'en:pork': ['meat', 'red-meat'], 'en:lamb': ['meat', 'red-meat'],
  'en:fish': ['fish'], 'en:shellfish': ['seafood'], 'en:dairy': ['dairy'], 'en:egg': ['egg'], 'en:honey': ['honey'],
  'en:cereal': ['grain'], 'en:wheat': ['gluten'], 'en:barley': ['gluten'], 'en:rye': ['gluten'], 'en:spelt': ['gluten'],
  'en:legume': ['legume'], 'en:soya': ['soy', 'legume'], 'en:soybean': ['soy', 'legume'], 'en:nut': ['nut'], 'en:peanut': ['peanut', 'legume'],
  'en:added-sugar': ['added-sugar'], 'en:vegetable': ['vegetable'], 'en:fruit': ['fruit'], 'en:alcohol': ['alcohol'],
  'en:starch': ['refined-starch'], 'en:potato': ['potato'], 'en:corn': ['corn'], 'en:olive-oil': ['olive-oil'],
};
const ALLERGEN_TRAITS: Record<string, string> = {
  'en:gluten': 'gluten', 'en:milk': 'dairy', 'en:eggs': 'egg', 'en:fish': 'fish', 'en:crustaceans': 'seafood', 'en:molluscs': 'seafood',
  'en:soybeans': 'soy', 'en:nuts': 'nut', 'en:peanuts': 'peanut',
};
const UPF_CLASSES = ['colour', 'emulsifier', 'thickener', 'flavour enhancer', 'glazing agent', 'stabiliser', 'humectant'];

function ancestors(tax: Taxonomy, tag: string, seen = new Set<string>()): Set<string> {
  for (const p of tax[tag]?.parents ?? []) if (!seen.has(p)) { seen.add(p); ancestors(tax, p, seen); }
  return seen;
}

function taxonomyTraits(tax: Taxonomy, tag: string): string[] {
  const e = tax[tag];
  const out = new Set<string>();
  for (const a of [tag, ...ancestors(tax, tag)]) for (const t of ANCESTOR_TRAITS[a] ?? []) out.add(t);
  const anc = ancestors(tax, tag);
  if (anc.has('en:vegetable-oil-and-fat') && !anc.has('en:olive-oil') && tag !== 'en:olive-oil') out.add('seed-oil');
  if (anc.has('en:cereal-flour') && !/whole/.test(tag)) out.add('refined-grain');
  if (/whole-?grain|wholemeal|whole-wheat/.test(tag)) out.add('whole-grain');
  const vegan = first(e?.vegan), vegetarian = first(e?.vegetarian);
  if (vegan === 'no') out.add('not-vegan'); else if (vegan === 'maybe') out.add('maybe-animal');
  if (vegetarian === 'no') out.add('not-vegetarian');
  for (const a of (first(e?.allergens) ?? '').split(',').map((x) => x.trim())) if (ALLERGEN_TRAITS[a]) out.add(ALLERGEN_TRAITS[a]);
  for (const c of (first(e?.additives_classes) ?? '').split(',').map((x) => x.trim().replace(/^en:/, '').replace(/-/g, ' '))) {
    if (c === 'sweetener') out.add('sweetener');
    if (UPF_CLASSES.includes(c)) out.add('upf-marker');
  }
  return [...out];
}

const tagSlug = (tag: string) => tag.replace(/^[a-z]{2}:/, '');
const first = (v?: Lang) => (v ? (v.en ?? Object.values(v)[0]) : undefined);
const cleanAdditiveName = (n: string) => n.replace(/^e\s?\d{3,4}[a-z]*\s*[-–]\s*/i, '').trim();

const keep = ([l, n]: [string, string]) => KEEP_LANGS.includes(l) && (l === 'en' || normalizeName(n).replace(/[^\p{L}\d]/gu, '').length >= 3);

/** The entry's name in each kept language. A foreign name under 3 letters is skipped ("so" is Hungarian for salt). */
function names(entry: TaxEntry): [string, string][] {
  return Object.entries(entry.name ?? {}).filter(keep);
}

/** The entry's synonym lists in the kept languages. */
function synonymList(entry: TaxEntry): [string, string][] {
  return Object.entries(entry.synonyms ?? {}).flatMap(([l, ns]) => ns.map((n): [string, string] => [l, n])).filter(keep);
}

/**
 * Synonyms are added after every entry exists: an entry is merged into another with the same name, and a synonym list
 * ("fatty acids: stearic acid, lauric acid ...") must not swallow entries of their own (lauric acid).
 */
const later: { tax: Taxonomy; tag: string; id: string; type: 'common' | 'INCI'; additive?: boolean }[] = [];

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\d]+/gu, '-').replace(/^-|-$/g, '');

/** The taxonomy entry a product tag stands for: the tag itself, or (tags in another language, "fr:sodium-laureth-sulfate") by name. */
function tagIndex(tax: Taxonomy): (tag: string) => string | undefined {
  const bySlug = new Map<string, string>();
  for (const [tag, e] of Object.entries(tax)) {
    for (const [, n] of [...names(e), ...synonymList(e)]) if (!bySlug.has(slug(n))) bySlug.set(slug(n), tag);
    if (!bySlug.has(tagSlug(tag))) bySlug.set(tagSlug(tag), tag);
  }
  return (tag) => (tax[tag] ? tag : bySlug.get(tagSlug(tag)));
}

export async function loadTaxonomies(seed: Seed, opts: SelectionOptions) {
  console.log('Taxonomies: downloading');
  const offIng = await fetchJson<Taxonomy>('https://static.openfoodfacts.org/data/taxonomies/ingredients.full.json');
  const offAdd = await fetchJson<Taxonomy>('https://static.openfoodfacts.org/data/taxonomies/additives.full.json');
  const obfIng = await fetchJson<Taxonomy>('https://static.openbeautyfacts.org/data/taxonomies/ingredients.full.json');

  console.log('Taxonomies: ranking by product counts');
  const offExport = exportCounts('off');
  const obfExport = exportCounts('obf');
  if (offExport) console.log(`  OFF: counts over the whole data export (${offExport.size} tags)`);
  let offCounts = offExport ?? (await facets(OFF_SOURCE, 20));
  if (!offCounts) {
    // OFF sheds load by turning facets off. Fall back to counting ingredients across the most-scanned
    // products, Canadian ones first (home market). Search is limited to 10 requests/minute.
    console.warn('  OFF facets down: sampling popular products via the search API (a few minutes)');
    offCounts = await sampleCounts();
  }
  // OBF facets now stop at the top 1,000 ingredients (later pages need a login). Rank the rest by how many
  // of the most-scanned products (Canadian first) use them, so common ones like sodium oleate aren't left out.
  const obfCounts = new Map<string, number>();
  /** Beauty tags in use that no taxonomy entry stands for, with how many products use them. */
  const obfMissing = new Map<string, number>();
  if (obfExport) {
    console.log(`  OBF: counts over the whole data export (${obfExport.size} tags)`);
    const find = tagIndex(obfIng);
    for (const [t, c] of obfExport) {
      const tag = find(t);
      if (tag) obfCounts.set(tag, (obfCounts.get(tag) ?? 0) + c);
      else obfMissing.set(t, c);
    }
  } else {
    const obfFacets = (await facets(OBF_SOURCE, 20)) ?? new Map<string, number>();
    console.log('  OBF: sampling popular products to rank ingredients past the facet list (a few minutes the first time)');
    const obfSample = await sampleCounts(OBF_SOURCE, 'obf_sample_counts.json', [['&countries_tags=en:canada', 15], ['&countries_tags=en:united-states', 10], ['', 15]]);
    for (const t of new Set([...obfFacets.keys(), ...obfSample.keys()])) obfCounts.set(t, (obfFacets.get(t) ?? 0) + (obfSample.get(t) ?? 0) / 1000);
  }

  // ---- food additives: all with an E-number ----
  for (const [tag, e] of Object.entries(offAdd)) {
    const num = first(e.e_number);
    if (!num) continue;
    const eNumber = `E${num.toUpperCase()}`;
    const canonical = cleanAdditiveName(e.name?.en ?? eNumber);
    const ing = seed.add(base({
      id: eNumber.toLowerCase(), canonical_name: canonical, e_number: eNumber, category: cls(e.additives_classes) ?? 'additive',
      domains: 'food', history_of_use: 'long_commercial', evidence_level: e.efsa_evaluation ? 'moderate' : 'none',
      wikidata: first(e.wikidata), frequency: offCounts.get(tag) ?? 0, sourceTags: [tag], traits: taxonomyTraits(offAdd, tag),
    }));
    seed.addSynonym(eNumber, ing.id, 'E-number');
    for (const [lang, n] of names(e)) seed.addSynonym(cleanAdditiveName(n), ing.id, lang === 'en' ? 'common' : 'other-language', lang);
    later.push({ tax: offAdd, tag, id: ing.id, type: 'common', additive: true });
  }

  // ---- food ingredients: top N by use ----
  const foodTags = Object.keys(offIng)
    .filter((t) => offIng[t].name?.en && !LABEL_TEXT.test(offIng[t].name!.en))
    .sort((a, b) => (offCounts!.get(b) ?? 0) - (offCounts!.get(a) ?? 0))
    .slice(0, opts.foodCount);
  for (const t of UNDISCLOSED) if (offIng[t] && !foodTags.includes(t)) foodTags.push(t);
  for (const tag of foodTags) {
    const e = offIng[tag];
    const num = first(e.e_number);
    const traits = taxonomyTraits(offIng, tag);
    // Plain foods (in the CIQUAL composition table, or a grain, vegetable, fruit, legume, nut, dairy, egg, fish or meat
    // that isn't refined or industrial) count as traditional: eaten for centuries.
    const plainFood = !num && (!!e.ciqual_food_code || ['grain', 'vegetable', 'fruit', 'legume', 'nut', 'dairy', 'egg', 'fish', 'meat'].some((t) => traits.includes(t)))
      && !['upf-marker', 'refined-starch', 'trans-fat', 'sweetener'].some((t) => traits.includes(t));
    const ing = seed.add(base({
      id: tagSlug(tag), canonical_name: e.name!.en, category: cls(e.additives_classes) ?? 'food',
      ...(num && { e_number: `E${num.toUpperCase()}` }),
      domains: 'food',
      // Plain foods with a CIQUAL composition entry are treated as traditional; the drafting step refines this.
      history_of_use: plainFood ? 'traditional' : 'long_commercial',
      evidence_level: plainFood ? 'moderate' : 'none',
      wikidata: first(e.wikidata), frequency: offCounts.get(tag) ?? 0, sourceTags: [tag], traits,
      undisclosed_mixture: UNDISCLOSED.has(tag) || undefined,
    }));
    for (const [lang, n] of names(e)) seed.addSynonym(n, ing.id, lang === 'en' ? 'common' : 'other-language', lang);
    later.push({ tax: offIng, tag, id: ing.id, type: 'common' });
  }

  // ---- personal-care ingredients: top N by use ----
  const beautyTags = Object.keys(obfIng)
    .filter((t) => (obfIng[t].name?.en ?? '').trim().length >= 3 && !LABEL_TEXT.test(obfIng[t].name!.en)) // junk tags like "p"
    .sort((a, b) => (obfCounts.get(b) ?? 0) - (obfCounts.get(a) ?? 0))
    .slice(0, opts.beautyCount);
  for (const t of UNDISCLOSED) if (obfIng[t] && !beautyTags.includes(t)) beautyTags.push(t);
  for (const tag of beautyTags) {
    const e = obfIng[tag];
    const cas = first(e.cas)?.trim();
    const ing = seed.add(base({
      id: tagSlug(tag), canonical_name: titleCase(e.name!.en), inci_name: e.name!.en.toUpperCase(),
      ...(cas && /^\d{2,7}-\d{2}-\d$/.test(cas) && { cas_number: cas }),
      category: cls(e.inci_functions) ?? 'cosmetic ingredient', domains: 'topical',
      history_of_use: 'long_commercial', evidence_level: e.cosing ? 'limited' : 'none',
      wikidata: first(e.wikidata), frequency: obfCounts.get(tag) ?? 0, sourceTags: [tag],
      undisclosed_mixture: UNDISCLOSED.has(tag) || undefined,
    }));
    for (const [lang, n] of names(e)) seed.addSynonym(n, ing.id, lang === 'en' ? 'INCI' : 'other-language', lang);
    later.push({ tax: obfIng, tag, id: ing.id, type: 'INCI' });
  }

  // ---- personal-care names in common use that the taxonomy lacks ("Aloe Barbadensis Leaf Juice", "Coco-Glucoside") ----
  // Name-only entries: no safety data (so "unknown", never "safe"); CAS, hazard lists and the name rules still apply.
  const spelled = exportNames('obf');
  const inFood = tagIndex(offIng);
  let added = 0;
  for (const [tag, c] of [...obfMissing].sort((a, b) => b[1] - a[1])) {
    if (c < MIN_NEW_NAME_PRODUCTS || inFood(tag) || offAdd[tag]) continue;
    const name = (spelled?.get(tag) ?? tagSlug(tag).replace(/-/g, ' ')).replace(/\s+/g, ' ').trim();
    if (LABEL_TEXT.test(name) || !/^[a-z]{2}:[a-z]/.test(tag) || name.length < 4 || name.length > 80 || /[%:;,]|\d{3,}/.test(name) || !/[a-z]{3}/i.test(name)) continue;
    const ing = seed.add(base({
      id: tagSlug(tag), canonical_name: titleCase(name), inci_name: name.toUpperCase(), category: 'cosmetic ingredient', domains: 'topical',
      history_of_use: 'long_commercial', evidence_level: 'none', frequency: c, sourceTags: [tag],
    }));
    seed.addSynonym(name, ing.id, 'INCI');
    seed.addSynonym(tagSlug(tag).replace(/-/g, ' '), ing.id, 'INCI'); // "peg 40 hydrogenated castor oil"
    added++;
  }
  if (obfExport) console.log(`  OBF: ${added} names in common use added that the taxonomy lacks`);
  // Synonym lists: the full taxonomy files, then the API's (it has a few more English and French spellings, e.g.
  // "FD&C Red No. 2"; cached after the first build).
  for (const x of later) {
    for (const [lang, n] of synonymList(x.tax[x.tag])) seed.addSynonym(x.additive ? cleanAdditiveName(n) : n, x.id, lang === 'en' ? x.type : 'other-language', lang);
  }
  await offSynonyms(seed, 'ingredients', foodTags);
  await offSynonyms(seed, 'additives', Object.keys(offAdd).filter((t) => offAdd[t].e_number));
  // Some additives are named only by their code in the taxonomy ("E924"). Use the longest English synonym instead.
  for (const ing of seed.ingredients.values()) {
    if (!/^e\s?\d/i.test(ing.canonical_name)) continue;
    const better = [...seed.synonyms.values()]
      .filter((x) => x.ingredient_id === ing.id && x.lang === 'en' && !/^e\s?\d/.test(x.text_normalized))
      .sort((a, b) => b.text_normalized.length - a.text_normalized.length)[0];
    if (better) ing.canonical_name = better.text_normalized.charAt(0).toUpperCase() + better.text_normalized.slice(1);
  }
  console.log(`Taxonomies: ${seed.ingredients.size} ingredients, ${seed.synonyms.size} synonyms`);
}

/** The JSON taxonomy has one name per language; the API also returns the synonym lists. */
async function offSynonyms(seed: Seed, tagtype: string, tags: string[]) {
  for (const lc of ['en', 'fr']) {
    for (let i = 0; i < tags.length; i += 80) {
      const batch = tags.slice(i, i + 80);
      const url = `${OFF_SOURCE}/api/v2/taxonomy?tagtype=${tagtype}&tags=${encodeURIComponent(batch.join(','))}&fields=name,synonyms&lc=${lc}`;
      let res: Record<string, { synonyms?: Record<string, string[]> }>;
      try {
        res = await fetchJson(url, { minDelayMs: 700 });
      } catch (e) {
        console.warn(`  synonyms batch failed (${lc} ${i}): ${(e as Error).message}`);
        continue;
      }
      for (const [tag, v] of Object.entries(res)) {
        const id = seed.byTagId(tag);
        if (!id) continue;
        for (const s of v.synonyms?.[lc] ?? []) {
          seed.addSynonym(tagtype === 'additives' ? cleanAdditiveName(s) : s, id, lc === 'en' ? 'common' : 'other-language', lc);
        }
      }
    }
  }
}

function cls(v?: Lang): string | undefined {
  const s = first(v);
  return s ? s.split(',')[0].trim().replace(/^en:/, '').replace(/-/g, ' ') : undefined;
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (_m, p, c) => p + c.toUpperCase());
}

function base(p: Omit<SeedIngredient, 'status' | 'origin'> & { undisclosed_mixture?: boolean }): SeedIngredient {
  const out: SeedIngredient = { status: 'provisional', origin: 'seed', ...p };
  if (!out.undisclosed_mixture) delete out.undisclosed_mixture;
  if (out.undisclosed_mixture) out.evidence_level = 'none';
  return out;
}
