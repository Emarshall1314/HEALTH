// Ingredient profile for the tap-an-ingredient sheet: what it is, where it comes from, how long
// people have used it, how it's made. Descriptive only: it never affects scores.
// Sources: Wikipedia (via the ingredient's Wikidata id), then, if you set up an AI, the AI fills the
// rest from pages it actually read. Cached for AI_REFRESH_DAYS so it works offline afterwards.
import type { SQLiteDatabase } from 'expo-sqlite';

import type { Ingredient } from '../engine/types';
import { AI_REFRESH_DAYS } from './config';
import { askTask } from './llm/providers';
import type { LlmConfig, LlmTask } from './llm/types';
import { hostOf } from './llm/validate';
import { USER_AGENT } from './off';

export interface About {
  summary: string | null;
  origin: string | null;
  history: string | null;
  manufacturing: string | null;
  sources: { url: string; label: string }[];
  provider: 'wikipedia' | 'ai' | 'wikipedia+ai' | 'database';
  fetchedAt: string;
}

type Db = Pick<SQLiteDatabase, 'getFirstSync' | 'runSync'>;
const DAY = 86400000;

export function cachedAbout(db: Db, id: string, now = new Date()): About | null {
  const r = db.getFirstSync<{ summary: string | null; origin: string | null; history: string | null; manufacturing: string | null; sources: string; provider: About['provider']; fetched_at: string; expires_at: string }>(
    'SELECT * FROM ingredient_about WHERE ingredient_id = ?', id);
  if (!r || r.expires_at <= now.toISOString()) return null;
  return { summary: r.summary, origin: r.origin, history: r.history, manufacturing: r.manufacturing, sources: JSON.parse(r.sources), provider: r.provider, fetchedAt: r.fetched_at };
}

/** First 3 sentences, without pronunciation brackets. */
export function trimExtract(extract: string): string {
  const clean = extract.replace(/\s*\([^)]*(?:pronounced|\/)[^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  const sentences = clean.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [clean];
  return sentences.slice(0, 3).join('').trim();
}

export async function wikipediaSummary(ing: Pick<Ingredient, 'canonical_name' | 'inci_name'> & { wikidata?: string | null }, fetchImpl: typeof fetch): Promise<{ text: string; url: string; title: string } | null> {
  const headers = { 'Api-User-Agent': USER_AGENT, 'User-Agent': USER_AGENT };
  const titles: string[] = [];
  if (ing.wikidata) {
    const r = await fetchImpl(`https://www.wikidata.org/wiki/Special:EntityData/${ing.wikidata}.json`, { headers });
    if (r.ok) {
      const j = (await r.json()) as { entities?: Record<string, { sitelinks?: { enwiki?: { title?: string } } }> };
      const t = j.entities?.[ing.wikidata]?.sitelinks?.enwiki?.title;
      if (t) titles.push(t);
    }
  }
  titles.push(ing.canonical_name, ...(ing.inci_name ? [ing.inci_name] : []));
  for (const t of titles) {
    const r = await fetchImpl(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t.replace(/ /g, '_'))}`, { headers });
    if (!r.ok) continue;
    const j = (await r.json()) as { type?: string; title?: string; extract?: string; content_urls?: { desktop?: { page?: string } } };
    if (j.type === 'disambiguation' || !j.extract) continue;
    return { text: trimExtract(j.extract), url: j.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(t)}`, title: j.title ?? t };
  }
  return null;
}

const ABOUT_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['summary', 'origin', 'history', 'manufacturing', 'sources'],
  properties: {
    summary: { type: 'string' }, origin: { type: 'string' }, history: { type: 'string' }, manufacturing: { type: 'string' },
    sources: { type: 'array', items: { type: 'string' } },
  },
};

export function aboutTask(ing: Pick<Ingredient, 'canonical_name' | 'inci_name' | 'e_number' | 'cas_number'>, wiki: { text: string; url: string } | null): LlmTask {
  const ids = [ing.inci_name && `INCI ${ing.inci_name}`, ing.e_number, ing.cas_number && `CAS ${ing.cas_number}`].filter(Boolean).join(', ');
  return {
    system: `You write a short, plain-language profile of one food or personal-care ingredient for a curious shopper.
Fields, each one or two short sentences, no advice and no safety verdicts:
- summary: what it is and what it does in products.
- origin: where it comes from (plant, animal, mineral, microbial or synthetic, and the source material).
- history: how long people have used it and for what (e.g. "eaten for thousands of years", "used in cosmetics since the 1950s").
- manufacturing: how it is made today.
- sources: the URLs you actually used.
Use "" for any field you could not find. Do not guess dates.`,
    user: (jsonInText) => `Ingredient: ${ing.canonical_name}${ids ? ` (${ids})` : ''}.` +
      (wiki ? `\n\nReference page:\n<page url="${wiki.url}">\n${wiki.text}\n</page>` : '') +
      (jsonInText ? '\n\nAnswer with only a JSON object with keys summary, origin, history, manufacturing, sources.' : ''),
    schema: ABOUT_SCHEMA,
    toolName: 'record_profile',
    toolDescription: 'Record the ingredient profile. Call exactly once.',
    contextUrls: wiki ? [wiki.url] : [],
  };
}

const field = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 400) : null);
const label = (url: string) => hostOf(url)?.replace(/^en\.wikipedia\.org$/, 'Wikipedia') ?? url;

/** Fetch (or refresh) the profile and cache it. Throws only if nothing at all could be fetched. */
export async function fetchAbout(db: Db, ing: Ingredient & { wikidata?: string | null }, opts: { llm?: LlmConfig | null; fetchImpl?: typeof fetch; now?: Date } = {}): Promise<About> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? new Date();
  const wiki = await wikipediaSummary(ing, fetchImpl).catch(() => null);
  let about: About = {
    // Wikipedia first; otherwise the database's own summary (Open Food Facts, PubChem, CosIng), with its source.
    summary: wiki?.text ?? ing.summary ?? null, origin: null, history: null, manufacturing: null,
    sources: wiki ? [{ url: wiki.url, label: 'Wikipedia' }] : ing.summary && ing.summary_source ? [{ url: ing.summary_source, label: label(ing.summary_source) }] : [],
    provider: 'wikipedia', fetchedAt: now.toISOString(),
  };
  if (opts.llm) {
    try {
      const ans = await askTask(opts.llm, aboutTask(ing, wiki), fetchImpl);
      const j = ans.json as Record<string, unknown>;
      const seen = new Set(ans.seenUrls.map((u) => u.replace(/[#?].*$/, '').replace(/\/+$/, '')));
      const cited = (Array.isArray(j.sources) ? j.sources : []).filter((u): u is string => typeof u === 'string' && seen.has(u.replace(/[#?].*$/, '').replace(/\/+$/, '')));
      // Only keep AI text that rests on at least one page it actually read.
      if (cited.length || wiki) {
        about = {
          summary: about.summary ?? field(j.summary), origin: field(j.origin), history: field(j.history), manufacturing: field(j.manufacturing),
          sources: [...about.sources, ...cited.filter((u) => u !== wiki?.url).slice(0, 4).map((u) => ({ url: u, label: label(u) }))],
          provider: wiki ? 'wikipedia+ai' : 'ai', fetchedAt: now.toISOString(),
        };
      }
    } catch {
      // keep the Wikipedia part
    }
  }
  if (!about.summary && !about.origin && !about.history && !about.manufacturing) throw new Error('No profile found');
  db.runSync(
    `INSERT INTO ingredient_about (ingredient_id, summary, origin, history, manufacturing, sources, provider, fetched_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(ingredient_id) DO UPDATE SET summary=excluded.summary, origin=excluded.origin, history=excluded.history, manufacturing=excluded.manufacturing,
       sources=excluded.sources, provider=excluded.provider, fetched_at=excluded.fetched_at, expires_at=excluded.expires_at`,
    ing.id, about.summary, about.origin, about.history, about.manufacturing, JSON.stringify(about.sources), about.provider, about.fetchedAt,
    new Date(now.getTime() + AI_REFRESH_DAYS * DAY).toISOString(),
  );
  return about;
}

/** What the database alone knows, for offline use before a profile was fetched. */
export function offlineAbout(ing: Ingredient): About {
  const history = { traditional: 'Eaten or used for centuries.', long_commercial: 'Decades of approved commercial use.', novel: 'Recent or little studied.' }[ing.history_of_use];
  return { summary: ing.summary ?? null, origin: null, history, manufacturing: null, sources: ing.summary_source ? [{ url: ing.summary_source, label: label(ing.summary_source) }] : [], provider: 'database', fetchedAt: '' };
}
