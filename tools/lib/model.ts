// In-memory seed being built. Sources add ingredients, synonyms, flags and market rows;
// build-seed.ts writes the result to seed.db.
import { extractCas, normalizeName } from '../../src/engine/normalize';
import type { Flag, Ingredient, MarketStatus, Synonym, SynonymType } from '../../src/engine/types';

export interface SeedIngredient extends Ingredient {
  wikidata?: string;
  /** Products using it in OFF/OBF; used for ranking and the review order. */
  frequency: number;
  /** Taxonomy tags this entry was built from (en:sugar, ...). */
  sourceTags: string[];
  traits?: string[];
}

/** A hazard-list entry kept whether or not it matched a seed ingredient, so the app can attach
 * flags to ingredients it identifies later (online tier 2) by CAS number or name. */
export interface HazardRef {
  cas: string[];
  names: string[];
  eNumber?: string;
  flag?: Omit<Flag, 'ingredient_id'>;
  market?: Omit<MarketStatus, 'ingredient_id'>;
}

export class Seed {
  refs: HazardRef[] = [];
  ingredients = new Map<string, SeedIngredient>();
  synonyms = new Map<string, Synonym>(); // key: text|ingredient
  flags: Flag[] = [];
  market: MarketStatus[] = [];
  /** Things a source wanted to attach but could not match. Reported, not stored. */
  unmatched: { source: string; name: string; cas?: string }[] = [];

  private byCas = new Map<string, string>();
  private byName = new Map<string, string>();
  private byWikidata = new Map<string, string>();
  private byTag = new Map<string, string>();
  private byE = new Map<string, string>();

  add(ing: SeedIngredient): SeedIngredient {
    const existing =
      (ing.wikidata && this.byWikidata.get(ing.wikidata)) ||
      (ing.cas_number && this.byCas.get(ing.cas_number)) ||
      (ing.e_number && this.byE.get(ing.e_number)) ||
      this.byName.get(normalizeName(ing.canonical_name));
    if (existing) {
      const cur = this.ingredients.get(existing)!;
      this.merge(cur, ing);
      return cur;
    }
    let id = ing.id;
    for (let n = 2; this.ingredients.has(id); n++) id = `${ing.id}-${n}`;
    const entry = { ...ing, id };
    this.ingredients.set(id, entry);
    this.index(entry);
    this.addSynonym(entry.canonical_name, id, 'common', 'en');
    if (entry.inci_name) this.addSynonym(entry.inci_name, id, 'INCI');
    return entry;
  }

  private merge(cur: SeedIngredient, ing: SeedIngredient) {
    cur.frequency += ing.frequency;
    cur.sourceTags.push(...ing.sourceTags);
    cur.inci_name ??= ing.inci_name;
    cur.e_number ??= ing.e_number;
    cur.cas_number ??= ing.cas_number;
    cur.wikidata ??= ing.wikidata;
    if (cur.domains !== ing.domains) cur.domains = 'both';
    if (ing.undisclosed_mixture) cur.undisclosed_mixture = true;
    if (ing.traits?.length) cur.traits = [...new Set([...(cur.traits ?? []), ...ing.traits])];
    this.index(cur);
    this.addSynonym(ing.canonical_name, cur.id, 'common', 'en');
    if (ing.inci_name) this.addSynonym(ing.inci_name, cur.id, 'INCI');
  }

  private index(e: SeedIngredient) {
    if (e.wikidata && !this.byWikidata.has(e.wikidata)) this.byWikidata.set(e.wikidata, e.id);
    if (e.cas_number && !this.byCas.has(e.cas_number)) this.byCas.set(e.cas_number, e.id);
    if (e.e_number && !this.byE.has(e.e_number)) this.byE.set(e.e_number, e.id);
    for (const t of e.sourceTags) if (!this.byTag.has(t)) this.byTag.set(t, e.id);
  }

  addSynonym(text: string, ingredientId: string, type: SynonymType, lang?: string) {
    const n = normalizeName(text);
    if (n.length < 2 || n.length > 120) return;
    const key = `${n}|${ingredientId}`;
    if (this.synonyms.has(key)) return;
    this.synonyms.set(key, { text_normalized: n, ingredient_id: ingredientId, type, ...(lang && { lang }) });
    if (!this.byName.has(n)) this.byName.set(n, ingredientId);
  }

  setCas(id: string, cas: string) {
    const e = this.ingredients.get(id);
    if (!e || e.cas_number) return;
    e.cas_number = cas;
    if (!this.byCas.has(cas)) this.byCas.set(cas, id);
  }

  byTagId(tag: string) { return this.byTag.get(tag); }

  /** Every entry a source's substance names: each CAS number and each exact name (a list row can cover several). */
  resolveAll(opts: { cas?: string[]; eNumber?: string; names?: string[] }): Set<string> {
    const ids = new Set<string>();
    for (const c of opts.cas ?? []) { const id = this.resolve({ cas: [c] }); if (id) ids.add(id); }
    if (opts.eNumber) { const id = this.resolve({ eNumber: opts.eNumber }); if (id) ids.add(id); }
    for (const n of opts.names ?? []) { const id = this.resolve({ names: [n] }); if (id) ids.add(id); }
    return ids;
  }

  /** Resolve a source's substance: CAS first, then E-number, then exact normalized name. */
  resolve(opts: { cas?: string[]; eNumber?: string; names?: string[] }): string | undefined {
    for (const c of opts.cas ?? []) {
      const valid = extractCas(c);
      if (valid && this.byCas.has(valid)) return this.byCas.get(valid);
    }
    if (opts.eNumber && this.byE.has(opts.eNumber)) return this.byE.get(opts.eNumber);
    for (const n of opts.names ?? []) {
      const id = this.byName.get(normalizeName(n));
      if (id) return id;
    }
    return undefined;
  }

  addRef(r: HazardRef) {
    this.refs.push({ ...r, cas: r.cas.map((c) => extractCas(c)).filter((c): c is string => !!c), names: r.names.filter((n) => n.trim().length > 2) });
  }

  /** Other entries for the same substance (same CAS): "Amaranth" (E123, food) and "CI 16185" (cosmetics). */
  private twins(id: string): string[] {
    const cas = this.ingredients.get(id)?.cas_number;
    return cas ? [...this.ingredients.values()].filter((i) => i.id !== id && i.cas_number === cas).map((i) => i.id) : [];
  }

  /** A flag for an ingredient, and for its twins (same CAS). */
  addFlag(f: Flag) {
    for (const id of [f.ingredient_id, ...this.twins(f.ingredient_id)]) this.addFlagOnce({ ...f, ingredient_id: id });
  }

  private addFlagOnce(f: Flag) {
    const dup = this.flags.find(
      (x) => x.ingredient_id === f.ingredient_id && x.authority === f.authority &&
        x.classification === f.classification && x.route === f.route,
    );
    if (!dup) this.flags.push(f);
  }

  /** One row per ingredient/market/use. A ban beats a restriction beats an allowance. */
  addMarket(m: MarketStatus) {
    for (const id of [m.ingredient_id, ...this.twins(m.ingredient_id)]) this.addMarketOnce({ ...m, ingredient_id: id });
  }

  private addMarketOnce(m: MarketStatus) {
    const rank = { allowed: 0, restricted: 1, 'phasing out': 2, banned: 3 } as const;
    const i = this.market.findIndex((x) => x.ingredient_id === m.ingredient_id && x.market === m.market && x.use === m.use);
    if (i < 0) this.market.push(m);
    else if (rank[m.status] > rank[this.market[i].status]) this.market[i] = m;
  }
}

/** All valid CAS numbers in a free-text cell ("1863-63-4 /2090-05-3 / ..."). */
export function casList(cell: string | undefined): string[] {
  if (!cell) return [];
  const out: string[] = [];
  for (const m of cell.matchAll(/\b\d{2,7}-\d{2}-\d\b/g)) {
    const c = extractCas(m[0]);
    if (c) out.push(c);
  }
  return out;
}

export const today = () => new Date().toISOString().slice(0, 10);
