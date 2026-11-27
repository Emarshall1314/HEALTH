// Fill in CAS numbers for food additives (OFF has E-numbers, not CAS), so CAS-keyed hazard
// lists can match them. Only accepted when PubChem's synonyms confirm the E-number.
import { extractCas } from '../../src/engine/normalize';
import { fetchJson } from '../lib/fetch';
import type { Seed } from '../lib/model';

interface Syn { InformationList?: { Information?: { Synonym?: string[] }[] } }

export async function enrichCas(seed: Seed) {
  const todo = [...seed.ingredients.values()].filter((i) => i.e_number && !i.cas_number);
  let found = 0;
  for (const ing of todo) {
    const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(ing.canonical_name)}/synonyms/JSON`;
    let syns: string[] = [];
    try {
      syns = (await fetchJson<Syn>(url, { retries: 1, minDelayMs: 250 })).InformationList?.Information?.[0]?.Synonym ?? [];
    } catch {
      continue; // 404 = PubChem doesn't know the name (mixtures, extracts)
    }
    const eNum = ing.e_number!.replace(/^E/, '');
    const confirms = syns.some((s) => new RegExp(`^(E|INS)\\s?-?${eNum}$`, 'i').test(s.trim()));
    if (!confirms) continue;
    const cas = syns.map((s) => extractCas(s.trim())).find((c) => c && /^\d{2,7}-\d{2}-\d$/.test(c.trim()));
    if (cas) { seed.setCas(ing.id, cas); found++; }
  }
  console.log(`PubChem: CAS found for ${found} of ${todo.length} additives`);
}
