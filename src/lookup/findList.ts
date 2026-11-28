// Finding an ingredient list that isn't on the product: lots of makeup has the list only on the box
// (thrown away), on a peel-off leaflet, or nowhere. In order:
//   1. the same product under another barcode in Open Beauty Facts / Open Food Facts (other regions often have it);
//   2. the AI, if it can search the web: it must cite the page it copied the list from, and the app then
//      fetches that page itself and checks the list is really on it.
// Whatever is found is labelled "found online" on the result. It is ingredient *text*: scoring is unchanged.
import { normalize, normalizeName } from '../engine/normalize';
import { parse } from '../engine/parse';
import type { IngredientStore } from '../engine/types';
import { ingredientsLookUsable } from '../pipeline';
import { AI_REFRESH_DAYS } from './config';
import { askTask } from './llm/providers';
import type { LlmConfig, LlmTask, ProviderAnswer } from './llm/types';
import { hostOf } from './llm/validate';
import { USER_AGENT, type ProductType } from './off';

export interface ProductHit {
  barcode: string;
  name: string;
  brand?: string;
  productType: ProductType;
  ingredientsText: string | null;
  source: 'OBF' | 'OFF';
  url: string;
}

export interface FoundList {
  text: string;
  sourceUrl: string;
  host: string;
  via: 'OBF' | 'OFF' | 'AI';
  /** The product name on the page it came from. */
  matchedName: string;
  /** true: the app read the page and the list is on it. false: the page blocks apps, but it's a known ingredient site or the brand's own. */
  checked: boolean;
}

export interface FindResult {
  found: FoundList | null;
  /** Plain-language notes on what was tried, for the "not found" screen. */
  tried: string[];
  offline?: boolean;
}

const SEARCH_FIELDS = 'code,product_name,product_name_en,brands,ingredients_text,ingredients_text_en,product_type';
const SITES: [ProductHit['source'], string][] = [['OBF', 'https://world.openbeautyfacts.org'], ['OFF', 'https://world.openfoodfacts.org']];

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** Full-text product search in Open Beauty Facts and Open Food Facts. Throws only if both are unreachable. */
export async function searchProducts(query: string, fetchImpl: typeof fetch = fetch, pageSize = 15): Promise<ProductHit[]> {
  const q = encodeURIComponent(query.trim());
  const results = await Promise.allSettled(SITES.map(async ([source, base]) => {
    const res = await fetchImpl(`${base}/cgi/search.pl?search_terms=${q}&search_simple=1&action=process&json=1&page_size=${pageSize}&fields=${SEARCH_FIELDS}`, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) throw new Error(`${source} HTTP ${res.status}`);
    const json = (await res.json()) as { products?: Record<string, unknown>[] };
    return (json.products ?? []).flatMap((p): ProductHit[] => {
      const code = str(p.code);
      const name = str(p.product_name_en) ?? str(p.product_name);
      if (!code || !name) return [];
      return [{
        barcode: code, name, ...(str(p.brands) && { brand: str(p.brands)!.split(',')[0].trim() }),
        productType: source === 'OBF' || p.product_type === 'beauty' ? 'beauty' : 'food',
        ingredientsText: str(p.ingredients_text_en) ?? str(p.ingredients_text) ?? null,
        source, url: `${base}/product/${code}`,
      }];
    });
  }));
  if (results.every((r) => r.status === 'rejected')) throw new Error((results[0] as PromiseRejectedResult).reason?.message ?? 'Search failed');
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}

const STOP = new Set(['the', 'and', 'de', 'la', 'le', 'by', 'with', 'for', 'new', 'york', 'ml', 'g', 'oz', 'fl']);
const tokens = (s: string) => new Set(normalize(s).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t)));

/** How much of the product you scanned (brand + name) the other name covers, 0..1. */
export function nameSimilarity(wanted: string, other: string): number {
  const a = tokens(wanted);
  const b = tokens(other);
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const t of a) if (b.has(t)) common++;
  return (2 * common) / (a.size + b.size);
}

/** Words that mean a different formula: both names must agree on them. Shade names don't matter (the result says shades differ). */
const VARIANT = ['waterproof', 'washable', 'tinted', 'spf', 'primer', 'remover', 'mineral', 'sheer', 'balm', 'oil', 'serum', 'cream', 'gel', 'spray', 'powder', 'liquid', 'stick', 'pencil', 'kids', 'baby', 'men', 'unscented', 'sensitive'];

export function sameVariant(a: string, b: string): boolean {
  const ta = tokens(a);
  const tb = tokens(b);
  return VARIANT.every((v) => ta.has(v) === tb.has(v));
}

const brandOk = (wanted?: string, other?: string) => !wanted || !other || nameSimilarity(wanted, other) >= 0.5 || normalize(other).includes(normalize(wanted));

/** Step 1: the same product, with a list, under another barcode. */
export function pickSameProduct(want: { name: string; brand?: string; barcode?: string }, hits: ProductHit[], store: IngredientStore): ProductHit | null {
  const wanted = `${want.brand ?? ''} ${want.name}`;
  const scored = hits
    .filter((h) => h.barcode !== want.barcode && h.ingredientsText && brandOk(want.brand, h.brand) && ingredientsLookUsable(h.ingredientsText, store))
    .map((h) => ({ h, s: nameSimilarity(wanted, `${h.brand ?? ''} ${h.name}`) }))
    .filter((x) => x.s >= 0.75 && sameVariant(wanted, `${x.h.brand ?? ''} ${x.h.name}`))
    .sort((x, y) => y.s - x.s);
  return scored[0]?.h ?? null;
}

// ------------------------------------------------------------ the AI step

/** Ingredient databases and big retailers: fine as a source even when they block the app from re-reading the page. */
const KNOWN_LIST_SITES = [
  'incidecoder.com', 'skinsort.com', 'cosdna.com', 'skincarisma.com', 'openbeautyfacts.org', 'openfoodfacts.org', 'ewg.org',
  'sephora.com', 'sephora.ca', 'ulta.com', 'shoppersdrugmart.ca', 'beauty.shoppersdrugmart.ca', 'boots.com', 'superdrug.com',
  'lookfantastic.com', 'cultbeauty.co.uk', 'walmart.com', 'walmart.ca', 'target.com', 'cvs.com', 'walgreens.com', 'london-drugs.com', 'londondrugs.com',
  'well.ca', 'amazon.com', 'amazon.ca', 'douglas.de', 'notino.com', 'feelunique.com', 'dermstore.com',
];
const onSite = (host: string, site: string) => host === site || host.endsWith(`.${site}`);

export const LIST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['found', 'product_name', 'ingredients', 'source_url'],
  properties: {
    found: { type: 'boolean' },
    product_name: { type: 'string' },
    ingredients: { type: 'string' },
    source_url: { type: 'string' },
  },
} as const;

const LIST_SYSTEM = `You find the published ingredient list of one specific consumer product (INCI list for cosmetics and personal care).
Search the brand's official website, major retailers, and ingredient databases such as INCIDecoder, Skinsort or CosDNA.
Rules:
- Copy the list exactly as published, in the published order, separated by commas. Keep any "+/-" or "may contain" shade colorants at the end.
- It must be this product: same brand, same product line and same kind of product. A different product, a different version or another shade range does not count: then set found to false.
- Only use a page you actually retrieved, and give that page's URL as source_url.
- Never reconstruct, merge or guess a list from similar products. If you cannot find it, set found to false and leave the other fields empty.
- You never rate or score anything.`;

export function listTask(want: { name: string; brand?: string; barcode?: string; productType?: ProductType }): LlmTask {
  return {
    system: LIST_SYSTEM,
    user: (jsonInText) => `Product: ${[want.brand, want.name].filter(Boolean).join(' ')}${want.barcode ? ` (barcode ${want.barcode})` : ''}${want.productType === 'food' ? ' (a food)' : want.productType === 'beauty' ? ' (a cosmetic or personal-care product)' : ''}.`
      + (jsonInText ? '\n\nAnswer with only a JSON object with keys found, product_name, ingredients, source_url.' : ''),
    schema: LIST_SCHEMA,
    toolName: 'record_ingredient_list',
    toolDescription: 'Record the ingredient list you found for this product (or found=false). Call exactly once, after searching.',
    contextUrls: [],
  };
}

const normUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/[#?].*$/, '').replace(/\/+$/, '').toLowerCase();

/** Page text without tags, normalised like ingredient names. */
export function pageText(html: string): string {
  return normalize(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#?\w+;/g, ' '))
    .replace(/[^a-z0-9]+/g, ' ');
}

/** Share of the list's first ingredients that appear on the page, 0..1. */
export function listOnPage(list: string, page: string): number {
  const names = parse(list).items.map((i) => normalizeName(i.name).replace(/[^a-z0-9]+/g, ' ').trim()).filter((n) => n.length > 2).slice(0, 15);
  if (!names.length) return 0;
  return names.filter((n) => page.includes(n)).length / names.length;
}

export type ListVerdict = { ok: true; list: FoundList } | { ok: false; why: string };

/** Every AI answer passes through here. `page` is the source page as the app fetched it (null = couldn't). */
export function checkListAnswer(answer: ProviderAnswer, want: { name: string; brand?: string }, store: IngredientStore, page: string | null): ListVerdict {
  const j = answer.json as Record<string, unknown>;
  if (!j || j.found !== true) return { ok: false, why: 'The AI did not find a published list for this product.' };
  const text = typeof j.ingredients === 'string' ? j.ingredients.trim() : '';
  const url = typeof j.source_url === 'string' ? j.source_url.trim() : '';
  const matchedName = typeof j.product_name === 'string' ? j.product_name.trim() : '';
  const host = hostOf(url);
  if (!host) return { ok: false, why: 'The AI gave no source page.' };
  const seen = answer.seenUrls.map(normUrl);
  const seenHosts = (answer.seenHosts ?? []).map((h) => h.toLowerCase().replace(/^www\./, ''));
  if (!seen.includes(normUrl(url)) && !seenHosts.includes(host)) return { ok: false, why: 'The source page was not among the pages the AI actually retrieved.' };
  if (parse(text).items.length < 3 || !ingredientsLookUsable(text, store)) return { ok: false, why: "What came back doesn't look like an ingredient list." };
  if (matchedName && ((nameSimilarity(`${want.brand ?? ''} ${want.name}`, matchedName) < 0.4 && !brandOk(want.brand, matchedName)) || !sameVariant(`${want.brand ?? ''} ${want.name}`, matchedName))) {
    return { ok: false, why: `The list found is for a different product (${matchedName}).` };
  }
  if (page !== null) {
    if (listOnPage(text, page) < 0.6) return { ok: false, why: `The list isn't on the page it was said to come from (${host}).` };
    return { ok: true, list: { text, sourceUrl: url, host, via: 'AI', matchedName, checked: true } };
  }
  // The page blocks apps from reading it. Accept only ingredient databases, big retailers, or the brand's own site.
  const brandSlug = (want.brand ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const trusted = KNOWN_LIST_SITES.some((s) => onSite(host, s)) || (brandSlug.length >= 4 && host.replace(/[^a-z0-9]/g, '').includes(brandSlug));
  if (!trusted) return { ok: false, why: `Couldn't check the page it came from (${host}).` };
  return { ok: true, list: { text, sourceUrl: url, host, via: 'AI', matchedName, checked: false } };
}

async function fetchPage(url: string, fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' } });
    if (!res.ok) return null;
    return pageText((await res.text()).slice(0, 2_000_000));
  } catch {
    return null;
  }
}

export interface ListCache {
  get(key: string): unknown | undefined;
  set(key: string, value: unknown, days: number): void;
}

export async function findListOnline(
  want: { name: string; brand?: string; barcode?: string; productType?: ProductType },
  opts: { store: IngredientStore; llm?: LlmConfig | null; llmSearches?: boolean; cache?: ListCache; fetchImpl?: typeof fetch },
): Promise<FindResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const tried: string[] = [];

  // 1. Same product, other barcode.
  try {
    const hits = await searchProducts([want.brand, want.name].filter(Boolean).join(' '), fetchImpl);
    const same = pickSameProduct(want, hits, opts.store);
    if (same) {
      return { found: { text: same.ingredientsText!, sourceUrl: same.url, host: hostOf(same.url)!, via: same.source, matchedName: [same.brand, same.name].filter(Boolean).join(' '), checked: true }, tried };
    }
    tried.push('No other entry for this product in Open Beauty Facts or Open Food Facts has the list.');
  } catch {
    return { found: null, tried: ["Couldn't reach Open Beauty Facts or Open Food Facts."], offline: true };
  }

  // 2. The AI, with web search.
  if (!opts.llm) { tried.push('AI look-ups are off (Settings), so the web was not searched.'); return { found: null, tried }; }
  if (opts.llmSearches === false) { tried.push("Your AI service can't search the web, so it can't look for the list."); return { found: null, tried }; }
  const key = `list:${normalize(`${want.brand ?? ''} ${want.name}`).trim()}:${want.barcode ?? ''}`;
  const cached = opts.cache?.get(key) as FoundList | null | undefined;
  if (cached !== undefined) {
    if (cached) return { found: cached, tried };
    tried.push(`The AI found no published list when it looked recently; it will look again after ${AI_REFRESH_DAYS} days.`);
    return { found: null, tried };
  }
  let answer: ProviderAnswer;
  try {
    answer = await askTask(opts.llm, listTask(want), fetchImpl);
  } catch (e) {
    tried.push(`The AI look-up failed: ${(e as Error).message}`);
    return { found: null, tried };
  }
  const j = answer.json as Record<string, unknown> | undefined;
  const url = typeof j?.source_url === 'string' ? j.source_url : '';
  const page = j?.found === true && hostOf(url) ? await fetchPage(url, fetchImpl) : null;
  const verdict = checkListAnswer(answer, want, opts.store, page);
  // Not found is remembered too, so the same product doesn't cost a look-up every scan.
  opts.cache?.set(key, verdict.ok ? verdict.list : null, verdict.ok ? AI_REFRESH_DAYS : 30);
  if (verdict.ok) return { found: verdict.list, tried };
  tried.push(verdict.why);
  return { found: null, tried };
}
