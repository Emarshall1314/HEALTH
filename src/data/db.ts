// App database: the bundled seed.db is copied on first launch (SQLiteProvider assetSource);
// this file adds migrations, the product cache, scan history, unknowns and preferences.
import type { SQLiteDatabase } from 'expo-sqlite';

import { normalizeName } from '../engine/normalize';
import type { FoodCategory, Nutriments } from '../engine/nutrition';
import type { Market, UseType } from '../engine/types';
import type { OffProduct, ProductType } from '../lookup/off';
import { MIGRATIONS } from './schema';
import { SqliteStore, type SyncDb } from './sqliteStore';

export const DB_NAME = 'scanner.db';
/** Products get reformulated: refresh cached lookups after this many days. */
export const PRODUCT_REFRESH_DAYS = 90;

/** Run any migrations newer than the database (the seed ships with all current ones). */
export async function migrate(db: SQLiteDatabase) {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  for (let v = row?.user_version ?? 0; v < MIGRATIONS.length; v++) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(MIGRATIONS[v]);
      await db.execAsync(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

/** The engine's IngredientStore is synchronous; expo-sqlite has a sync API for exactly this. */
export function syncAdapter(db: SQLiteDatabase): SyncDb {
  return {
    prepare: (sql: string) => ({
      all: (...args: unknown[]) => db.getAllSync(sql, ...(args as never[])),
      get: (...args: unknown[]) => db.getFirstSync(sql, ...(args as never[])) ?? undefined,
    }),
  };
}

export function ingredientStore(db: SQLiteDatabase) {
  return new SqliteStore(syncAdapter(db));
}

// ---------------- products (cache) ----------------

export interface CachedProduct {
  barcode: string;
  name: string;
  brand?: string;
  productType: ProductType;
  useType: UseType;
  ingredientsRaw: string | null;
  source: string;
  fetchedAt: string;
  nutriments: Nutriments | null;
  foodCategory: FoodCategory | null;
  novaGroup?: number;
  nutriscoreGrade?: string;
  /** The page an ingredient list was found on, when it came from the web. */
  sourceUrl?: string;
}

type ProductRow = {
  barcode: string; name: string | null; brand: string | null; product_type: ProductType; use_type: UseType;
  ingredients_raw: string | null; source: string; fetched_at: string; nutriments: string | null;
  food_category: FoodCategory | null; nova_group: number | null; nutriscore_grade: string | null; source_url: string | null;
};

export function getProduct(db: SQLiteDatabase, barcode: string): (CachedProduct & { stale: boolean }) | null {
  const r = db.getFirstSync<ProductRow>('SELECT * FROM products WHERE barcode = ?', barcode);
  if (!r) return null;
  const ageDays = (Date.now() - Date.parse(r.fetched_at)) / 86400000;
  return {
    barcode: r.barcode, name: r.name ?? 'Unnamed product', ...(r.brand && { brand: r.brand }),
    productType: r.product_type, useType: r.use_type, ingredientsRaw: r.ingredients_raw, source: r.source,
    fetchedAt: r.fetched_at, nutriments: r.nutriments ? (JSON.parse(r.nutriments) as Nutriments) : null,
    foodCategory: r.food_category, ...(r.nova_group !== null && { novaGroup: r.nova_group }),
    ...(r.nutriscore_grade && { nutriscoreGrade: r.nutriscore_grade }), ...(r.source_url && { sourceUrl: r.source_url }), stale: ageDays > PRODUCT_REFRESH_DAYS,
  };
}

/** Save or update a product. Label-photo text replaces database text: it's what's on the pack you hold. */
export function saveProduct(db: SQLiteDatabase, p: CachedProduct) {
  db.runSync(
    `INSERT INTO products (barcode, name, brand, product_type, use_type, ingredients_raw, source, fetched_at, nutriments, food_category, nova_group, nutriscore_grade, source_url)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(barcode) DO UPDATE SET name=excluded.name, brand=excluded.brand, product_type=excluded.product_type, use_type=excluded.use_type,
       ingredients_raw=excluded.ingredients_raw, source=excluded.source, fetched_at=excluded.fetched_at, nutriments=excluded.nutriments,
       food_category=excluded.food_category, nova_group=excluded.nova_group, nutriscore_grade=excluded.nutriscore_grade, source_url=excluded.source_url`,
    p.barcode, p.name, p.brand ?? null, p.productType, p.useType, p.ingredientsRaw, p.source, p.fetchedAt,
    p.nutriments ? JSON.stringify(p.nutriments) : null, p.foodCategory, p.novaGroup ?? null, p.nutriscoreGrade ?? null, p.sourceUrl ?? null,
  );
}

export function fromOff(p: OffProduct): CachedProduct {
  return {
    barcode: p.barcode, name: p.name, ...(p.brand && { brand: p.brand }), productType: p.productType, useType: p.useType,
    ingredientsRaw: p.ingredientsText, source: p.source, fetchedAt: new Date().toISOString(), nutriments: p.nutriments,
    foodCategory: p.foodCategory, ...(p.novaGroup !== undefined && { novaGroup: p.novaGroup }),
    ...(p.nutriscoreGrade && { nutriscoreGrade: p.nutriscoreGrade }),
  };
}

// ---------------- scans, unknowns, prefs ----------------

export type ScanMethod = 'barcode' | 'label photo' | 'typed';

export interface ScanSnapshot {
  barcode?: string;
  method: ScanMethod;
  photoPath?: string;
  name?: string;
  brand?: string;
  ingredientsRaw: string;
  useType: UseType;
  source?: string;
  sourceUrl?: string;
  nutriments?: Nutriments | null;
  foodCategory?: FoodCategory | null;
  novaGroup?: number;
}

export function recordScan(db: SQLiteDatabase, s: ScanSnapshot): number {
  const r = db.runSync(
    `INSERT INTO scans (product_id, timestamp, method, photo_path, name, brand, ingredients_raw, use_type, source, nutriments, food_category, nova_group, source_url)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    s.barcode ?? null, new Date().toISOString(), s.method, s.photoPath ?? null, s.name ?? null, s.brand ?? null, s.ingredientsRaw,
    s.useType, s.source ?? null, s.nutriments ? JSON.stringify(s.nutriments) : null, s.foodCategory ?? null, s.novaGroup ?? null, s.sourceUrl ?? null,
  );
  return r.lastInsertRowId;
}

/** Update a scan in place (e.g. you added the nutrition panel after the first result). */
export function updateScan(db: SQLiteDatabase, id: number, s: ScanSnapshot) {
  db.runSync(
    `UPDATE scans SET name=?, brand=?, ingredients_raw=?, use_type=?, source=?, source_url=?, nutriments=?, food_category=?, nova_group=? WHERE id=?`,
    s.name ?? null, s.brand ?? null, s.ingredientsRaw, s.useType, s.source ?? null, s.sourceUrl ?? null,
    s.nutriments ? JSON.stringify(s.nutriments) : null, s.foodCategory ?? null, s.novaGroup ?? null, id,
  );
}

export interface ScanRow extends ScanSnapshot { id: number; timestamp: string }

type ScanDbRow = {
  id: number; product_id: string | null; timestamp: string; method: ScanMethod; photo_path: string | null; name: string | null;
  brand: string | null; ingredients_raw: string | null; use_type: UseType | null; source: string | null; nutriments: string | null;
  food_category: FoodCategory | null; nova_group: number | null; source_url: string | null;
};

/** Newest first. Scans from before this was stored (no text) fall back to the cached product. */
export function listScans(db: SQLiteDatabase, limit = 500): ScanRow[] {
  const rows = db.getAllSync<ScanDbRow & { p_name: string | null; p_brand: string | null; p_text: string | null; p_use: UseType | null }>(
    `SELECT s.*, p.name AS p_name, p.brand AS p_brand, p.ingredients_raw AS p_text, p.use_type AS p_use
     FROM scans s LEFT JOIN products p ON p.barcode = s.product_id ORDER BY s.timestamp DESC LIMIT ?`, limit);
  return rows
    .filter((r) => r.ingredients_raw ?? r.p_text)
    .map((r) => ({
      id: r.id, timestamp: r.timestamp, method: r.method, ...(r.product_id && { barcode: r.product_id }),
      ...(r.photo_path && { photoPath: r.photo_path }), name: r.name ?? r.p_name ?? undefined, brand: r.brand ?? r.p_brand ?? undefined,
      ingredientsRaw: (r.ingredients_raw ?? r.p_text)!, useType: r.use_type ?? r.p_use ?? 'leave-on', source: r.source ?? undefined, ...(r.source_url && { sourceUrl: r.source_url }),
      nutriments: r.nutriments ? (JSON.parse(r.nutriments) as Nutriments) : null, foodCategory: r.food_category,
      ...(r.nova_group !== null && { novaGroup: r.nova_group }),
    }));
}

/** Name a product you scanned or photographed (it was "Unnamed product"): the saved product and this scan. */
export function nameProduct(db: SQLiteDatabase, name: string, opts: { barcode?: string; scanId?: number }) {
  if (opts.barcode) db.runSync('UPDATE products SET name = ? WHERE barcode = ?', name, opts.barcode);
  if (opts.scanId !== undefined) db.runSync('UPDATE scans SET name = ? WHERE id = ?', name, opts.scanId);
}

export function deleteScan(db: SQLiteDatabase, id: number) {
  db.runSync('DELETE FROM scans WHERE id = ?', id);
}

/** Names that matched nothing: queued for online lookup (Phase 5) and retried later. */
/** "Don't use" an AI-assessed entry (it shows as unknown again), or use it again. Curated entries are left alone. */
export function setEntryUsed(db: SQLiteDatabase, id: string, used: boolean) {
  db.runSync(
    `UPDATE ingredients SET status = ? WHERE id = ? AND status != 'curated'`,
    used ? 'provisional' : 'rejected', id,
  );
  // Names that went unknown because of this can be looked at again.
  if (used) db.runSync("UPDATE unknowns SET status = 'resolved' WHERE ingredient_id = ? OR status = 'ignored'", id);
}

export function recordUnknowns(db: SQLiteDatabase, names: string[]) {
  const now = new Date().toISOString();
  for (const n of names) {
    db.runSync(
      `INSERT INTO unknowns (raw_text, normalized, seen_count, first_seen, status) VALUES (?, ?, 1, ?, 'pending')
       ON CONFLICT(normalized) DO UPDATE SET seen_count = seen_count + 1`,
      n, n.toLowerCase().trim(), now,
    );
  }
}

export interface Prefs { homeMarket: Market; avoid: string[]; sensitivities: string[] }

export function getPrefs(db: SQLiteDatabase): Prefs {
  const r = db.getFirstSync<{ home_market: Market; avoid_list: string; sensitivities: string }>('SELECT home_market, avoid_list, sensitivities FROM user_prefs WHERE id = 1');
  return {
    homeMarket: r?.home_market ?? 'CA',
    avoid: r ? (JSON.parse(r.avoid_list) as string[]) : [],
    sensitivities: r ? (JSON.parse(r.sensitivities) as string[]) : [],
  };
}

// ---------------- settings ----------------

export function getSetting(db: Pick<SQLiteDatabase, 'getFirstSync'>, key: string): string | null {
  return db.getFirstSync<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', key)?.value ?? null;
}

export function setSetting(db: Pick<SQLiteDatabase, 'runSync'>, key: string, value: string | null) {
  if (value === null) db.runSync('DELETE FROM app_settings WHERE key = ?', key);
  else db.runSync('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

export function setAvoid(db: Pick<SQLiteDatabase, 'runSync'>, avoid: string[]) {
  db.runSync('UPDATE user_prefs SET avoid_list = ? WHERE id = 1', JSON.stringify([...new Set(avoid)]));
}

export function setSensitivities(db: Pick<SQLiteDatabase, 'runSync'>, ids: string[]) {
  db.runSync('UPDATE user_prefs SET sensitivities = ? WHERE id = 1', JSON.stringify([...new Set(ids)]));
}

export function setHomeMarket(db: SQLiteDatabase, market: Market) {
  db.runSync('UPDATE user_prefs SET home_market = ? WHERE id = 1', market);
}

// ---------------- diets and learned names ----------------

export function getDiets(db: Pick<SQLiteDatabase, 'getFirstSync'>): string[] {
  const v = getSetting(db, 'diets');
  return v ? (JSON.parse(v) as string[]) : [];
}

export function setDiets(db: Pick<SQLiteDatabase, 'runSync'>, ids: string[]) {
  setSetting(db, 'diets', JSON.stringify([...new Set(ids)]));
}

/** Remember a correction you made, so the same label text matches straight away next time. */
export function addLearnedSynonym(db: Pick<SQLiteDatabase, 'runSync'>, text: string, ingredientId: string) {
  const n = normalizeName(text);
  if (n.length < 2) return;
  const r = db.runSync("INSERT OR IGNORE INTO synonyms (text_normalized, ingredient_id, type) VALUES (?, ?, 'learned')", n, ingredientId);
  if (r.changes) db.runSync('INSERT INTO synonyms_fts (text_normalized, ingredient_id) VALUES (?, ?)', n, ingredientId);
}

// ---------------- cached AI answers other than ingredient evidence ----------------

/** Remembers AI answers (e.g. a product's ingredient list found online) in llm_cache until they expire. */
export function answerCache(db: SQLiteDatabase, provider: string, model: string, now = () => new Date()) {
  return {
    get(key: string): unknown | undefined {
      const r = db.getFirstSync<{ response: string }>('SELECT response FROM llm_cache WHERE key = ? AND expires_at > ?', key, now().toISOString());
      return r ? JSON.parse(r.response) : undefined;
    },
    set(key: string, value: unknown, days: number) {
      const t = now();
      db.runSync(
        `INSERT INTO llm_cache (key, provider, model, response, created_at, expires_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(key) DO UPDATE SET provider=excluded.provider, model=excluded.model, response=excluded.response, created_at=excluded.created_at, expires_at=excluded.expires_at`,
        key, provider, model, JSON.stringify(value), t.toISOString(), new Date(t.getTime() + days * 86400000).toISOString(),
      );
    },
  };
}
