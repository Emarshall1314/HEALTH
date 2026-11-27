// Tier 2: identify an unknown ingredient online without AI. PubChem gives identity (name, CAS,
// E-number); Open Food Facts / Open Beauty Facts confirm it's a known food or cosmetic ingredient.
// Flags then come from the on-device hazard index (hazardIndex.ts), not from the internet.
import { extractCas, normalizeName } from '../engine/normalize';
import type { Domain } from '../engine/types';
import { USER_AGENT } from './off';

const PUBCHEM = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug';

export interface Identity {
  canonicalName: string;
  cas?: string;
  eNumber?: string;
  cid?: number;
  domains: Domain;
  sourceUrl: string;
  /** Extra names to store as synonyms (a few, English). */
  synonyms: string[];
  /** Short reference texts with their URLs, for AI providers that cannot search. */
  context: { url: string; text: string }[];
}

type Json = Record<string, unknown>;

export function parsePubchemTitle(j: Json): { cid: number; title: string } | null {
  const p = ((j.PropertyTable as Json)?.Properties as Json[] | undefined)?.[0];
  return p && typeof p.CID === 'number' && typeof p.Title === 'string' ? { cid: p.CID, title: p.Title } : null;
}

export function parsePubchemSynonyms(j: Json): { cas?: string; eNumber?: string; names: string[] } {
  const syn = (((j.InformationList as Json)?.Information as Json[] | undefined)?.[0]?.Synonym ?? []) as string[];
  const cas = syn.map((x) => extractCas(x.trim())).find((c): c is string => !!c);
  const eRaw = syn.find((x) => /^E\s?-?\d{3,4}[a-z]?$/i.test(x.trim()));
  const names = syn.filter((x) => /^[A-Za-z][A-Za-z0-9 ,()'-]{2,60}$/.test(x) && !/\d{2,}-\d{2}-\d/.test(x)).slice(0, 8);
  return { ...(cas && { cas }), ...(eRaw && { eNumber: `E${eRaw.replace(/\D/g, '')}${(/[a-z]$/i.exec(eRaw.trim())?.[0] ?? '').toUpperCase()}` }), names };
}

export function parsePubchemDescription(j: Json): string {
  const info = ((j.InformationList as Json)?.Information ?? []) as Json[];
  return info.map((i) => i.Description).filter((d): d is string => typeof d === 'string').join('\n').slice(0, 3000);
}

export function suggestionMatches(j: Json, name: string): boolean {
  const want = normalizeName(name);
  return ((j.suggestions ?? []) as string[]).some((s) => normalizeName(s) === want);
}

async function getJson(fetchImpl: typeof fetch, url: string, ua = false): Promise<Json | null> {
  const res = await fetchImpl(url, ua ? { headers: { 'User-Agent': USER_AGENT } } : undefined);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return (await res.json()) as Json;
}

/** null = nothing found. Throws on network failure (so the caller can retry later). */
export async function identify(name: string, fetchImpl: typeof fetch = fetch): Promise<Identity | null> {
  const q = encodeURIComponent(name);
  const [food, beauty, titleJ] = await Promise.all([
    getJson(fetchImpl, `https://world.openfoodfacts.org/api/v3/taxonomy_suggestions?tagtype=ingredients&string=${q}&lc=en&limit=10`, true),
    getJson(fetchImpl, `https://world.openbeautyfacts.org/api/v3/taxonomy_suggestions?tagtype=ingredients&string=${q}&lc=en&limit=10`, true),
    getJson(fetchImpl, `${PUBCHEM}/compound/name/${q}/property/Title/JSON`),
  ]);
  const inFood = !!food && suggestionMatches(food, name);
  const inBeauty = !!beauty && suggestionMatches(beauty, name);
  const title = titleJ ? parsePubchemTitle(titleJ) : null;
  if (!title && !inFood && !inBeauty) return null;

  const domains: Domain = inFood && inBeauty ? 'both' : inFood ? 'food' : inBeauty ? 'topical' : 'both';
  if (!title) {
    const site = inFood ? 'https://world.openfoodfacts.org' : 'https://world.openbeautyfacts.org';
    return { canonicalName: name.replace(/\b\w/g, (c) => c.toUpperCase()), domains, sourceUrl: `${site}/facets/ingredients/${encodeURIComponent(name)}`, synonyms: [], context: [] };
  }
  const [synJ, descJ] = await Promise.all([
    getJson(fetchImpl, `${PUBCHEM}/compound/cid/${title.cid}/synonyms/JSON`),
    getJson(fetchImpl, `${PUBCHEM}/compound/cid/${title.cid}/description/JSON`),
  ]);
  const syn = synJ ? parsePubchemSynonyms(synJ) : { names: [] as string[] };
  const page = `https://pubchem.ncbi.nlm.nih.gov/compound/${title.cid}`;
  const description = descJ ? parsePubchemDescription(descJ) : '';
  return {
    canonicalName: title.title, ...(syn.cas && { cas: syn.cas }), ...(syn.eNumber && { eNumber: syn.eNumber }), cid: title.cid,
    domains, sourceUrl: page, synonyms: syn.names,
    context: description ? [{ url: page, text: `${title.title}${syn.cas ? ` (CAS ${syn.cas})` : ''}. ${description}` }] : [],
  };
}
