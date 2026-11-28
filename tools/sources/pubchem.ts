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

/** Names that are mixtures, botanicals or groups: PubChem would return an arbitrary single compound. */
const NOT_ONE_COMPOUND = /\b(extract|oil|oils|butter|juice|powder|wax|copolymer|crosspolymer|polymer|ferment|filtrate|flower|leaf|leaves|seed|root|fruit|peel|bark|fragrance|parfum|aroma|flavou?r|colou?rants?|pigments?|lysate|hydrolyzed|hydrolysed|protein|starch|gum|resin|milk|honey|clay|mud|salts|esters|acids|alcohols|silicones|parabens|sulfates|extracts|derivatives|blend|mixture|complex)\b|[(),/&+]/;

/**
 * CAS numbers for cosmetic and food chemicals that came without one, looked up by exact name in PubChem,
 * so CAS-keyed hazard lists and FDA/CosIng data can match them. Accepted only when the name is one of the
 * compound's own synonyms and the name isn't a mixture, botanical or group.
 */
export async function enrichCasByName(seed: Seed) {
  const todo = [...seed.ingredients.values()].filter((i) => !i.cas_number && !i.e_number && !i.undisclosed_mixture
    && i.history_of_use !== 'traditional' && i.canonical_name.length >= 4 && !NOT_ONE_COMPOUND.test(i.canonical_name.toLowerCase()));
  let found = 0;
  for (const ing of todo) {
    const name = ing.canonical_name.toLowerCase();
    let syns: string[] = [];
    try {
      syns = (await fetchJson<Syn>(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(name)}/synonyms/JSON`, { retries: 1, minDelayMs: 220 }))
        .InformationList?.Information?.[0]?.Synonym ?? [];
    } catch {
      continue;
    }
    // The name must be one of the compound's main names (PubChem lists the most important first);
    // a match deep in the list ("palm" on chloroxylenol) is a coincidence, not an identity.
    if (!syns.slice(0, 5).some((s) => s.trim().toLowerCase() === name)) continue;
    const cas = syns.map((s) => s.trim()).find((s) => /^\d{2,7}-\d{2}-\d$/.test(s) && extractCas(s) === s);
    if (cas) { seed.setCas(ing.id, cas); found++; }
  }
  console.log(`PubChem: CAS found by name for ${found} of ${todo.length} other chemicals`);
}
