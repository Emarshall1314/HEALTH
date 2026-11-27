// App database: the bundled seed.db is copied on first launch (SQLiteProvider assetSource);
// this file adds migrations, the product cache, scan history, unknowns and preferences.
import type { SQLiteDatabase } from 'expo-sqlite';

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
}

type ProductRow = {
  barcode: string; name: string | null; brand: string | null; product_type: ProductType; use_type: UseType;
  ingredients_raw: string | null; source: string; fetched_at: string; nutriments: string | null;
  food_category: FoodCategory | null; nova_group: number | null; nutriscore_grade: string | null;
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
    ...(r.nutriscore_grade && { nutriscoreGrade: r.nutriscore_grade }), stale: ageDays > PRODUCT_REFRESH_DAYS,
  };
}

/** Save or update a product. Label-photo text replaces database text: it's what's on the pack you hold. */
export function saveProduct(db: SQLiteDatabase, p: CachedProduct) {
  db.runSync(
    `INSERT INTO products (barcode, name, brand, product_type, use_type, ingredients_raw, source, fetched_at, nutriments, food_category, nova_group, nutriscore_grade)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(barcode) DO UPDATE SET name=excluded.name, brand=excluded.brand, product_type=excluded.product_type, use_type=excluded.use_type,
       ingredients_raw=excluded.ingredients_raw, source=excluded.source, fetched_at=excluded.fetched_at, nutriments=excluded.nutriments,
       food_category=excluded.food_category, nova_group=excluded.nova_group, nutriscore_grade=excluded.nutriscore_grade`,
    p.barcode, p.name, p.brand ?? null, p.productType, p.useType, p.ingredientsRaw, p.source, p.fetchedAt,
    p.nutriments ? JSON.stringify(p.nutriments) : null, p.foodCategory, p.novaGroup ?? null, p.nutriscoreGrade ?? null,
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

export function recordScan(db: SQLiteDatabase, productId: string | null, method: ScanMethod, photoPath?: string) {
  db.runSync('INSERT INTO scans (product_id, timestamp, method, photo_path) VALUES (?,?,?,?)', productId, new Date().toISOString(), method, photoPath ?? null);
}

/** Names that matched nothing: queued for online lookup (Phase 5) and retried later. */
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

export interface Prefs { homeMarket: Market; avoidList: string[] }

export function getPrefs(db: SQLiteDatabase): Prefs {
  const r = db.getFirstSync<{ home_market: Market; avoid_list: string }>('SELECT home_market, avoid_list FROM user_prefs WHERE id = 1');
  return { homeMarket: r?.home_market ?? 'CA', avoidList: r ? (JSON.parse(r.avoid_list) as string[]) : [] };
}
