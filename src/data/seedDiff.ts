// Database updates as diffs between two seed databases. Used by the app (merging a newer bundled
// seed after an app update) and by tools/make-update.ts (signed update files for GitHub Releases).
// A diff only ever touches seed data: your scans, products, settings, curated entries, AI-assessed
// entries (ids "u-…", "AI-assessed" flags) and learned synonyms are left alone.

export interface DiffDb {
  all(sql: string, ...params: unknown[]): Record<string, unknown>[];
  get(sql: string, ...params: unknown[]): Record<string, unknown> | undefined;
  run(sql: string, ...params: unknown[]): void;
}

type Row = Record<string, unknown>;

export interface SeedDiff {
  format: 1;
  from_seed_version: string;
  to_seed_version: string;
  rubric_version: string;
  /** Full rubric JSON when the rules changed. */
  rubric?: unknown;
  ingredients: { upsert: Row[]; delete: string[] };
  synonyms: { upsert: Row[]; delete: [string, string][] };
  flags: { replace_for: string[]; rows: Row[] };
  market_status: { replace_for: string[]; rows: Row[] };
  hazard_refs?: Row[];
}

export const INGREDIENT_COLS = ['id', 'canonical_name', 'inci_name', 'e_number', 'cas_number', 'category', 'domains', 'score_ingested', 'score_topical',
  'confidence', 'evidence_level', 'history_of_use', 'undisclosed_mixture', 'summary', 'status', 'origin', 'rubric_version', 'last_reviewed', 'source_url', 'assessed_at', 'wikidata', 'traits', 'summary_source', 'evidence_basis'];
const FLAG_COLS = ['ingredient_id', 'authority', 'classification', 'route', 'detail', 'as_of', 'source_url'];
const MARKET_COLS = ['ingredient_id', 'market', 'use', 'status', 'effective_date', 'reason', 'source_url', 'as_of'];
const REF_COLS = ['key_type', 'key', 'kind', 'authority', 'classification', 'route', 'detail', 'market', 'use', 'status', 'effective_date', 'reason', 'source_url', 'as_of'];

/** Seed-managed rows only. */
const SEED_INGREDIENTS = "SELECT * FROM ingredients WHERE id NOT LIKE 'u-%'";
const SEED_FLAGS = "SELECT * FROM flags WHERE ingredient_id NOT LIKE 'u-%' AND (detail IS NULL OR detail NOT LIKE 'AI-assessed%')";
const SEED_SYNONYMS = "SELECT * FROM synonyms WHERE type != 'learned' AND ingredient_id NOT LIKE 'u-%'";

const pick = (r: Row, cols: string[]) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null]));
const stable = (rows: Row[], cols: string[]) => JSON.stringify(rows.map((r) => cols.map((c) => r[c] ?? null)).sort());
const meta = (db: DiffDb, key: string) => (db.get('SELECT value FROM meta WHERE key = ?', key)?.value as string | undefined) ?? '';

function groupBy(rows: Row[]): Map<string, Row[]> {
  const m = new Map<string, Row[]>();
  for (const r of rows) {
    const k = r.ingredient_id as string;
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(r);
  }
  return m;
}

export function makeDiff(oldDb: DiffDb, newDb: DiffDb, opts: { rubric?: unknown } = {}): SeedDiff {
  const oldIng = new Map(oldDb.all(SEED_INGREDIENTS).map((r) => [r.id as string, r]));
  const newIng = newDb.all(SEED_INGREDIENTS);
  const upsert = newIng.filter((r) => {
    const o = oldIng.get(r.id as string);
    return !o || JSON.stringify(pick(o, INGREDIENT_COLS)) !== JSON.stringify(pick(r, INGREDIENT_COLS));
  }).map((r) => pick(r, INGREDIENT_COLS));
  const newIds = new Set(newIng.map((r) => r.id as string));
  const del = [...oldIng.keys()].filter((id) => !newIds.has(id) && oldIng.get(id)!.origin === 'seed');

  const synKey = (r: Row) => `${r.text_normalized}|${r.ingredient_id}`;
  const oldSyn = new Map(oldDb.all(SEED_SYNONYMS).map((r) => [synKey(r), r]));
  const newSyn = new Map(newDb.all(SEED_SYNONYMS).map((r) => [synKey(r), r]));
  const synUp = [...newSyn.entries()].filter(([k]) => !oldSyn.has(k)).map(([, r]) => pick(r, ['text_normalized', 'ingredient_id', 'type', 'lang']));
  const synDel = [...oldSyn.keys()].filter((k) => !newSyn.has(k)).map((k) => k.split('|') as [string, string]);

  const perIngredient = (sqlOld: string, sqlNew: string, cols: string[]) => {
    const o = groupBy(oldDb.all(sqlOld)), n = groupBy(newDb.all(sqlNew));
    const ids = [...new Set([...o.keys(), ...n.keys()])].filter((id) => stable(o.get(id) ?? [], cols) !== stable(n.get(id) ?? [], cols));
    return { replace_for: ids, rows: ids.flatMap((id) => (n.get(id) ?? []).map((r) => pick(r, cols))) };
  };
  const flags = perIngredient(SEED_FLAGS, SEED_FLAGS, FLAG_COLS);
  const market = perIngredient("SELECT * FROM market_status WHERE ingredient_id NOT LIKE 'u-%'", "SELECT * FROM market_status WHERE ingredient_id NOT LIKE 'u-%'", MARKET_COLS);

  const oldRefs = oldDb.all('SELECT * FROM hazard_refs');
  const newRefs = newDb.all('SELECT * FROM hazard_refs');
  const refsChanged = stable(oldRefs, REF_COLS) !== stable(newRefs, REF_COLS);

  const rubricVersion = meta(newDb, 'rubric_version');
  return {
    format: 1,
    from_seed_version: meta(oldDb, 'seed_version'),
    to_seed_version: meta(newDb, 'seed_version'),
    rubric_version: rubricVersion,
    ...(opts.rubric !== undefined && rubricVersion !== meta(oldDb, 'rubric_version') && { rubric: opts.rubric }),
    ingredients: { upsert, delete: del },
    synonyms: { upsert: synUp, delete: synDel },
    flags,
    market_status: market,
    ...(refsChanged && { hazard_refs: newRefs.map((r) => pick(r, REF_COLS)) }),
  };
}

export interface ApplyReport { ingredients: number; deleted: number; skippedCurated: number; flagsFor: number; synonyms: number; rubric: boolean }

/** Apply inside a transaction (the caller's). Curated entries keep their content. */
export function applyDiff(db: DiffDb, diff: SeedDiff, onRubric?: (rubric: unknown) => void): ApplyReport {
  if (diff.format !== 1) throw new Error(`Unknown update format ${String(diff.format)}`);
  const rep: ApplyReport = { ingredients: 0, deleted: 0, skippedCurated: 0, flagsFor: 0, synonyms: 0, rubric: false };
  const isCurated = (id: string) => db.get('SELECT status FROM ingredients WHERE id = ?', id)?.status === 'curated';

  for (const r of diff.ingredients.upsert) {
    if (isCurated(r.id as string)) { rep.skippedCurated++; continue; }
    const cols = INGREDIENT_COLS.filter((c) => c in r);
    db.run(`INSERT INTO ingredients (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
            ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${c}=excluded.${c}`).join(',')}`, ...cols.map((c) => r[c]));
    rep.ingredients++;
  }
  for (const id of diff.ingredients.delete) {
    if (isCurated(id)) { rep.skippedCurated++; continue; }
    // Keep the row if your history or learned names point at it; just stop using it.
    db.run("UPDATE ingredients SET status = 'rejected' WHERE id = ?", id);
    rep.deleted++;
  }
  for (const [text, id] of diff.synonyms.delete) {
    db.run("DELETE FROM synonyms WHERE text_normalized = ? AND ingredient_id = ? AND type != 'learned'", text, id);
  }
  // Many rows per statement: a big update adds tens of thousands of names, and each call into the database costs.
  const SYN_BATCH = 200;
  for (let i = 0; i < diff.synonyms.upsert.length; i += SYN_BATCH) {
    const chunk = diff.synonyms.upsert.slice(i, i + SYN_BATCH);
    db.run(`INSERT OR IGNORE INTO synonyms (text_normalized, ingredient_id, type, lang) VALUES ${chunk.map(() => '(?,?,?,?)').join(',')}`,
      ...chunk.flatMap((s) => [s.text_normalized, s.ingredient_id, s.type, s.lang ?? null]));
    rep.synonyms += chunk.length;
  }
  // The name search index mirrors the synonyms table. Rebuild it in one go rather than row by row: looking a row up
  // in it by name is a full scan, which made a big update take tens of minutes on a phone.
  if (diff.synonyms.delete.length || diff.synonyms.upsert.length) {
    db.run('DELETE FROM synonyms_fts');
    db.run('INSERT INTO synonyms_fts (text_normalized, ingredient_id) SELECT text_normalized, ingredient_id FROM synonyms');
  }
  for (const id of diff.flags.replace_for) {
    db.run("DELETE FROM flags WHERE ingredient_id = ? AND (detail IS NULL OR detail NOT LIKE 'AI-assessed%')", id);
    rep.flagsFor++;
  }
  for (const f of diff.flags.rows) db.run(`INSERT INTO flags (${FLAG_COLS.join(',')}) VALUES (${FLAG_COLS.map(() => '?').join(',')})`, ...FLAG_COLS.map((c) => f[c]));
  for (const id of diff.market_status.replace_for) db.run('DELETE FROM market_status WHERE ingredient_id = ?', id);
  for (const m of diff.market_status.rows) db.run(`INSERT OR REPLACE INTO market_status (${MARKET_COLS.join(',')}) VALUES (${MARKET_COLS.map(() => '?').join(',')})`, ...MARKET_COLS.map((c) => m[c]));
  if (diff.hazard_refs) {
    db.run('DELETE FROM hazard_refs');
    for (const r of diff.hazard_refs) db.run(`INSERT INTO hazard_refs (${REF_COLS.join(',')}) VALUES (${REF_COLS.map(() => '?').join(',')})`, ...REF_COLS.map((c) => r[c]));
  }
  if (diff.rubric !== undefined && onRubric) { onRubric(diff.rubric); rep.rubric = true; }
  db.run("INSERT INTO meta (key, value) VALUES ('seed_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", diff.to_seed_version);
  db.run("INSERT INTO meta (key, value) VALUES ('rubric_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", diff.rubric_version);
  return rep;
}
