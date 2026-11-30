// Resolves unknown ingredient names when online. Tiers (SPEC.md "Offline vs online"):
//   0/1 local match (the database may have grown) -> 2 PubChem / OFF / OBF identity + on-device hazard index
//   -> 3 AI with sources (any provider), cached for AI_REFRESH_DAYS.
// Everything it writes is provisional. Curated entries are never changed.
import type { SQLiteDatabase } from 'expo-sqlite';

import { syncAdapter, ingredientStore } from '../data/db';
import { matchOne } from '../engine/match';
import { normalizeName } from '../engine/normalize';
import { defaultRubric } from '../engine/rubric';
import { AI_REFRESH_DAYS, RESOLVE_BATCH, UNKNOWN_RETRY_DAYS } from './config';
import { hazardsFor } from './hazardIndex';
import { askProvider } from './llm/providers';
import type { EvidenceRequest, LlmConfig } from './llm/types';
import { validateEvidence, type Validated } from './llm/validate';
import { identify, type Identity } from './tier2';

export type AppDb = Pick<SQLiteDatabase, 'runSync' | 'getAllSync' | 'getFirstSync'>;

export interface ResolveReport {
  checked: number;
  resolvedLocally: number;
  identified: number;
  aiAssessed: number;
  aiRefreshed: number;
  skippedCurated: number;
  stillUnknown: number;
  offline: boolean;
  errors: string[];
}

const DAY = 86400000;
const iso = (d: Date) => d.toISOString();
const slug = (s: string) => normalizeName(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'ingredient';

function addSynonym(db: AppDb, text: string, id: string, type: string) {
  const n = normalizeName(text);
  if (n.length < 2) return;
  const r = db.runSync('INSERT OR IGNORE INTO synonyms (text_normalized, ingredient_id, type) VALUES (?,?,?)', n, id, type);
  if (r.changes) db.runSync('INSERT INTO synonyms_fts (text_normalized, ingredient_id) VALUES (?,?)', n, id);
}

function isRejected(db: AppDb, idn: Identity): boolean {
  return !!db.getFirstSync(
    "SELECT 1 FROM ingredients WHERE status = 'rejected' AND (cas_number = ? OR e_number = ? OR lower(canonical_name) = ?)",
    idn.cas ?? '', idn.eNumber ?? '', idn.canonicalName.toLowerCase(),
  );
}

/** The label's own wording, as a name ("medium chain triglycerides" -> "Medium Chain Triglycerides"). */
const asName = (raw: string) => raw.trim().replace(/\b\w/g, (c) => c.toUpperCase());

function createFromIdentity(db: AppDb, raw: string, idn: Identity): string {
  // Named as on your label, not as the lookup source calls it (PubChem: "medium chain triglycerides" is "Medium chain
  // fatty acid oil"); the source's name is kept as another name for it.
  const name = /\p{L}{3}/u.test(raw) ? asName(raw) : idn.canonicalName;
  let id = `u-${slug(name)}`;
  for (let i = 2; db.getFirstSync('SELECT 1 FROM ingredients WHERE id = ?', id); i++) id = `u-${slug(name)}-${i}`;
  db.runSync(
    `INSERT INTO ingredients (id, canonical_name, e_number, cas_number, category, domains, evidence_level, history_of_use, undisclosed_mixture, status, origin, rubric_version, source_url)
     VALUES (?,?,?,?,?,?,'none','long_commercial',0,'provisional','OFF',?,?)`,
    id, name, idn.eNumber ?? null, idn.cas ?? null, 'identified online', idn.domains, defaultRubric.version, idn.sourceUrl,
  );
  for (const n of [raw, idn.canonicalName, ...idn.synonyms]) addSynonym(db, n, id, 'learned');
  const { flags, market } = hazardsFor(syncAdapter(db as SQLiteDatabase), id, { cas: idn.cas, eNumber: idn.eNumber, names: [raw, idn.canonicalName, ...idn.synonyms] });
  for (const f of flags) db.runSync('INSERT INTO flags (ingredient_id, authority, classification, route, detail, as_of, source_url) VALUES (?,?,?,?,?,?,?)', id, f.authority, f.classification, f.route, f.detail ?? null, f.as_of, f.source_url);
  for (const m of market) db.runSync('INSERT OR IGNORE INTO market_status (ingredient_id, market, use, status, effective_date, reason, source_url, as_of) VALUES (?,?,?,?,?,?,?,?)', id, m.market, m.use, m.status, m.effective_date ?? null, m.reason, m.source_url, m.as_of);
  return id;
}

/** AI answer for a name: from the cache while it's fresh, otherwise asked and validated, then cached. */
export async function assessWithCache(db: AppDb, llm: LlmConfig, req: EvidenceRequest, now: Date, fetchImpl: typeof fetch, force = false): Promise<Validated> {
  const key = `${normalizeName(req.name)}|${defaultRubric.version}`;
  if (!force) {
    const hit = db.getFirstSync<{ response: string }>('SELECT response FROM llm_cache WHERE key = ? AND expires_at > ?', key, iso(now));
    if (hit) return JSON.parse(hit.response) as Validated;
  }
  const answer = await askProvider(llm, req, fetchImpl);
  const v = validateEvidence(answer);
  db.runSync(
    `INSERT INTO llm_cache (key, provider, model, response, created_at, expires_at) VALUES (?,?,?,?,?,?)
     ON CONFLICT(key) DO UPDATE SET provider=excluded.provider, model=excluded.model, response=excluded.response, created_at=excluded.created_at, expires_at=excluded.expires_at`,
    key, llm.provider, llm.model, JSON.stringify(v), iso(now), iso(new Date(now.getTime() + AI_REFRESH_DAYS * DAY)),
  );
  return v;
}

/** Write AI evidence onto an entry. Returns false (and changes nothing) for curated entries. */
export function applyEvidence(db: AppDb, id: string, v: Validated, llm: LlmConfig, now: Date): boolean {
  const cur = db.getFirstSync<{ status: string }>('SELECT status FROM ingredients WHERE id = ?', id);
  if (!cur || cur.status !== 'provisional') return false; // curated: never overwritten; rejected: you said don't use it
  const e = v.evidence;
  db.runSync(
    `UPDATE ingredients SET summary=?, history_of_use=?, evidence_level=?, domains=?, origin='LLM', status='provisional', assessed_at=?, rubric_version=? WHERE id=?`,
    e.summary, e.history_of_use, e.evidence_level, e.domains, iso(now), defaultRubric.version, id,
  );
  db.runSync("DELETE FROM flags WHERE ingredient_id = ? AND detail LIKE 'AI-assessed%'", id);
  const day = iso(now).slice(0, 10);
  for (const f of e.flags) {
    db.runSync('INSERT INTO flags (ingredient_id, authority, classification, route, detail, as_of, source_url) VALUES (?,?,?,?,?,?,?)',
      id, f.authority, f.classification, f.route, `AI-assessed (${llm.provider}), cited source`, day, f.source_url);
  }
  return true;
}

export async function resolvePending(db: AppDb, opts: { fetchImpl?: typeof fetch; llm?: LlmConfig | null; now?: Date } = {}): Promise<ResolveReport> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? new Date();
  const llm = opts.llm ?? null;
  const report: ResolveReport = { checked: 0, resolvedLocally: 0, identified: 0, aiAssessed: 0, aiRefreshed: 0, skippedCurated: 0, stillUnknown: 0, offline: false, errors: [] };
  const store = () => ingredientStore(db as SQLiteDatabase); // fresh each time: entries change as we go

  const pending = db.getAllSync<{ raw_text: string; normalized: string; attempts: number; last_attempt: string | null }>(
    "SELECT raw_text, normalized, attempts, last_attempt FROM unknowns WHERE status = 'pending' ORDER BY seen_count DESC LIMIT ?", RESOLVE_BATCH * 3,
  ).filter((u) => !u.last_attempt || now.getTime() - Date.parse(u.last_attempt) >= UNKNOWN_RETRY_DAYS * DAY * Math.max(1, u.attempts)).slice(0, RESOLVE_BATCH);

  const resolved = (u: { normalized: string }, id: string) =>
    db.runSync("UPDATE unknowns SET status = 'resolved', ingredient_id = ?, last_attempt = ? WHERE normalized = ?", id, iso(now), u.normalized);

  for (const u of pending) {
    report.checked++;
    // Tier 0/1: maybe the database already knows it now (seed update, or an earlier name resolved).
    const local = matchOne({ raw: u.raw_text, name: u.raw_text, children: [] }, store());
    if (local.ingredient) { resolved(u, local.ingredient.id); report.resolvedLocally++; continue; }

    let id: string | null = null;
    let idn: Identity | null = null;
    try {
      idn = await identify(u.raw_text, fetchImpl);
    } catch (e) {
      report.offline = true;
      report.errors.push((e as Error).message);
      break; // offline or service down: try again next time
    }
    if (idn) {
      const s = store();
      const existing = (idn.cas && s.findByCas(idn.cas)) || (idn.eNumber && s.findByENumber(idn.eNumber)) || s.findExact(normalizeName(idn.canonicalName));
      if (!existing && isRejected(db, idn)) {
        // You marked this one "Don't use": keep it unknown rather than assessing it again under a new entry.
        db.runSync("UPDATE unknowns SET status = 'ignored', last_attempt = ? WHERE normalized = ?", iso(now), u.normalized);
        continue;
      }
      if (existing) {
        addSynonym(db, u.raw_text, existing.id, 'learned'); // 'learned' synonyms survive database updates
        resolved(u, existing.id);
        report.identified++;
        continue;
      }
      id = createFromIdentity(db, u.raw_text, idn);
      report.identified++;
    }

    if (llm) {
      try {
        const v = await assessWithCache(db, llm, {
          name: idn?.canonicalName ?? u.raw_text, ...(idn?.cas && { cas: idn.cas }), ...(idn?.eNumber && { eNumber: idn.eNumber }),
          context: idn?.context ?? [],
        }, now, fetchImpl);
        // No identity and no cited evidence: probably a misread word. Don't invent an entry for it.
        if (!id && (v.evidence.evidence_level !== 'none' || v.evidence.flags.length > 0) && v.sources.length > 0) {
          id = createFromIdentity(db, u.raw_text, { canonicalName: asName(u.raw_text), domains: v.evidence.domains, sourceUrl: v.sources[0], synonyms: [], context: [] });
        }
        if (id) {
          if (applyEvidence(db, id, v, llm, now)) report.aiAssessed++;
          else report.skippedCurated++;
        }
      } catch (e) {
        report.errors.push(`AI: ${(e as Error).message}`);
      }
    }

    if (id) resolved(u, id);
    else {
      db.runSync('UPDATE unknowns SET attempts = attempts + 1, last_attempt = ? WHERE normalized = ?', iso(now), u.normalized);
      report.stillUnknown++;
    }
  }

  // Re-check AI entries older than AI_REFRESH_DAYS.
  if (llm && !report.offline) {
    const cutoff = iso(new Date(now.getTime() - AI_REFRESH_DAYS * DAY));
    const stale = db.getAllSync<{ id: string; canonical_name: string; cas_number: string | null; e_number: string | null }>(
      "SELECT id, canonical_name, cas_number, e_number FROM ingredients WHERE origin = 'LLM' AND status = 'provisional' AND (assessed_at IS NULL OR assessed_at < ?) LIMIT 5", cutoff,
    );
    for (const ing of stale) {
      try {
        const v = await assessWithCache(db, llm, { name: ing.canonical_name, ...(ing.cas_number && { cas: ing.cas_number }), ...(ing.e_number && { eNumber: ing.e_number }) }, now, fetchImpl, true);
        if (applyEvidence(db, ing.id, v, llm, now)) report.aiRefreshed++;
      } catch (e) {
        report.errors.push(`AI refresh: ${(e as Error).message}`);
        break;
      }
    }
  }
  return report;
}
