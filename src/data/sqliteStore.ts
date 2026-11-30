// IngredientStore over a synchronous SQLite handle (node:sqlite in tools; the app wraps expo-sqlite the same way).
import { trigrams } from '../engine/match';
import type { Flag, Ingredient, IngredientStore, MarketStatus, Synonym } from '../engine/types';

export interface SyncDb {
  prepare(sql: string): { all(...args: unknown[]): unknown[]; get(...args: unknown[]): unknown };
}

type Row = Record<string, unknown>;

function toIngredient(r: Row | undefined): Ingredient | undefined {
  if (!r) return undefined;
  const out = { ...r, undisclosed_mixture: !!r.undisclosed_mixture, traits: typeof r.traits === 'string' ? JSON.parse(r.traits) : undefined } as unknown as Ingredient;
  for (const k of Object.keys(out) as (keyof Ingredient)[]) if (out[k] === null) delete out[k];
  return out;
}

export class SqliteStore implements IngredientStore {
  private cache = new Map<string, Ingredient | undefined>();
  constructor(private db: SyncDb) {}

  getIngredient(id: string) {
    if (!this.cache.has(id)) {
      this.cache.set(id, toIngredient(this.db.prepare("SELECT * FROM ingredients WHERE id = ? AND status != 'rejected'").get(id) as Row));
    }
    return this.cache.get(id);
  }
  findExact(n: string) {
    // A name can belong to two entries ("stearic acid": its own entry and E570 "fatty acids"): the entry with that
    // name wins, and rejected entries never do. The bundled database beats an entry the app looked up online ('u-')
    // when both know a name, so a later database that learns the name takes over.
    const r = this.db.prepare(`SELECT s.ingredient_id FROM synonyms s JOIN ingredients i ON i.id = s.ingredient_id
      WHERE s.text_normalized = ? AND i.status != 'rejected'
      ORDER BY lower(i.canonical_name) = ? DESC, lower(coalesce(i.inci_name, '')) = ? DESC, i.id LIKE 'u-%' ASC, s.rowid LIMIT 1`).get(n, n, n) as Row | undefined;
    return r ? this.getIngredient(r.ingredient_id as string) : undefined;
  }
  findByENumber(e: string) {
    const r = this.db.prepare('SELECT id FROM ingredients WHERE e_number = ? LIMIT 1').get(e) as Row | undefined;
    return r ? this.getIngredient(r.id as string) : undefined;
  }
  findByCI(ci: string) {
    const r = this.db.prepare("SELECT ingredient_id FROM synonyms WHERE type = 'CI' AND replace(upper(text_normalized), ' ', '') = ? LIMIT 1").get(ci) as Row | undefined;
    return r ? this.getIngredient(r.ingredient_id as string) : this.findExact(`ci ${ci.slice(2)}`);
  }
  findByCas(cas: string) {
    const r = this.db.prepare('SELECT id FROM ingredients WHERE cas_number = ? LIMIT 1').get(cas) as Row | undefined;
    return r ? this.getIngredient(r.id as string) : undefined;
  }
  /** FTS5 trigram index narrows to names sharing trigrams; the matcher scores them. */
  fuzzyCandidates(n: string): Synonym[] {
    const grams = [...trigrams(n)].map((g) => g.trim()).filter((g) => g.length === 3 && !g.includes('"'));
    if (!grams.length) return [];
    const q = [...new Set(grams)].map((g) => `"${g}"`).join(' OR ');
    try {
      return this.db.prepare('SELECT text_normalized, ingredient_id FROM synonyms_fts WHERE synonyms_fts MATCH ? ORDER BY rank LIMIT 60').all(q) as Synonym[];
    } catch {
      return [];
    }
  }
  private vocab?: Set<string>;
  vocabulary(): Set<string> {
    if (!this.vocab) {
      this.vocab = new Set();
      for (const r of this.db.prepare("SELECT text_normalized FROM synonyms").all() as { text_normalized: string }[]) {
        for (const w of r.text_normalized.match(/[a-z]+/g) ?? []) this.vocab.add(w);
      }
    }
    return this.vocab;
  }
  flagsFor(id: string) { return this.db.prepare('SELECT * FROM flags WHERE ingredient_id = ?').all(id) as Flag[]; }
  marketStatusFor(id: string) {
    return (this.db.prepare('SELECT * FROM market_status WHERE ingredient_id = ?').all(id) as Row[]).map((r) => {
      const o = { ...r };
      if (o.effective_date === null) delete o.effective_date;
      return o as unknown as MarketStatus;
    });
  }
}
