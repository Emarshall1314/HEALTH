// In-memory IngredientStore. Used by tests and by tools; the app uses the SQLite one.
import { normalizeName } from './normalize';
import type { Flag, Ingredient, IngredientStore, MarketStatus, Synonym } from './types';

export interface StoreData {
  ingredients: Ingredient[];
  synonyms: Synonym[];
  flags: Flag[];
  marketStatus: MarketStatus[];
}

export class MemoryStore implements IngredientStore {
  private byId = new Map<string, Ingredient>();
  private bySyn = new Map<string, string>();
  private byE = new Map<string, string>();
  private byCI = new Map<string, string>();
  private byCas = new Map<string, string>();
  private synonyms: Synonym[] = [];

  constructor(private data: StoreData) {
    for (const ing of data.ingredients) {
      if (ing.status === 'rejected') continue;
      this.byId.set(ing.id, ing);
      this.addSyn({ text_normalized: normalizeName(ing.canonical_name), ingredient_id: ing.id, type: 'common' });
      if (ing.inci_name) this.addSyn({ text_normalized: normalizeName(ing.inci_name), ingredient_id: ing.id, type: 'INCI' });
      if (ing.e_number) this.byE.set(ing.e_number.toUpperCase().replace(/[^A-Z0-9]/g, ''), ing.id);
      if (ing.cas_number) this.byCas.set(ing.cas_number, ing.id);
    }
    for (const s of data.synonyms) {
      if (!this.byId.has(s.ingredient_id)) continue;
      this.addSyn({ ...s, text_normalized: normalizeName(s.text_normalized) });
      if (s.type === 'CI') this.byCI.set(s.text_normalized.toUpperCase().replace(/[^A-Z0-9]/g, ''), s.ingredient_id);
    }
  }

  private addSyn(s: Synonym) {
    if (!this.bySyn.has(s.text_normalized)) this.bySyn.set(s.text_normalized, s.ingredient_id);
    this.synonyms.push(s);
  }

  getIngredient(id: string) { return this.byId.get(id); }
  findExact(n: string) { const id = this.bySyn.get(n); return id ? this.byId.get(id) : undefined; }
  findByENumber(e: string) { const id = this.byE.get(e); return id ? this.byId.get(id) : undefined; }
  findByCI(ci: string) { const id = this.byCI.get(ci); return id ? this.byId.get(id) : undefined; }
  findByCas(cas: string) { const id = this.byCas.get(cas); return id ? this.byId.get(id) : undefined; }
  fuzzyCandidates(_n: string) { return this.synonyms; }
  private vocab?: Set<string>;
  vocabulary() {
    this.vocab ??= new Set(this.synonyms.flatMap((s) => s.text_normalized.match(/[a-z]+/g) ?? []));
    return this.vocab;
  }
  flagsFor(id: string) { return this.data.flags.filter((f) => f.ingredient_id === id); }
  marketStatusFor(id: string) { return this.data.marketStatus.filter((m) => m.ingredient_id === id); }
}
