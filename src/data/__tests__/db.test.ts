// Runs the app's data layer against real SQLite (node:sqlite), starting from the shipped seed.db.
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

import { analyse } from '../../pipeline';
import { getPrefs, getProduct, ingredientStore, listScans, migrate, recordScan, recordUnknowns, saveProduct, updateScan } from '../db';
import { MIGRATIONS } from '../schema';

/** The subset of expo-sqlite's API that db.ts uses, over node:sqlite. */
function fakeExpoDb(path: string): SQLiteDatabase {
  const db = new DatabaseSync(path);
  const api = {
    execAsync: async (sql: string) => { db.exec(sql); },
    getFirstAsync: async (sql: string, ...p: unknown[]) => db.prepare(sql).get(...(p as never[])) ?? null,
    withTransactionAsync: async (fn: () => Promise<void>) => { db.exec('BEGIN'); try { await fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } },
    getFirstSync: (sql: string, ...p: unknown[]) => db.prepare(sql).get(...(p as never[])) ?? null,
    getAllSync: (sql: string, ...p: unknown[]) => db.prepare(sql).all(...(p as never[])),
    runSync: (sql: string, ...p: unknown[]) => { const r = db.prepare(sql).run(...(p as never[])); return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) }; },
  };
  return api as unknown as SQLiteDatabase;
}

describe('app database over the shipped seed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'seed-'));
  const path = join(dir, 'scanner.db');
  copyFileSync(join(__dirname, '../../../assets/seed.db'), path);
  const db = fakeExpoDb(path);

  it('migrates the bundled seed to the current schema', async () => {
    await migrate(db);
    expect((db.getFirstSync('PRAGMA user_version') as { user_version: number }).user_version).toBe(MIGRATIONS.length);
    expect(getPrefs(db)).toEqual({ homeMarket: 'CA', avoidList: [] });
  });

  it('scores a label against the real seed, fully offline', () => {
    const a = analyse({ ingredientsText: 'Water (Aqua), Glycerin, Cetearyl Alcohol, Fragrance (Parfum), Phenoxyethanol, BHA', useType: 'leave-on', homeMarket: 'CA' }, ingredientStore(db));
    expect(a.ingredients.score).toBe(59);
  });

  it('caches products and re-opens them offline', () => {
    saveProduct(db, { barcode: '3017620422003', name: 'Nutella', productType: 'food', useType: 'ingested', ingredientsRaw: 'Sugar, palm oil', source: 'OFF', fetchedAt: new Date().toISOString(), nutriments: { energy_kj: 2252, sugars: 56.3, saturated_fat: 10.6, salt: 0.107, protein: 6.3 }, foodCategory: 'general', novaGroup: 3 });
    const p = getProduct(db, '3017620422003')!;
    expect(p).toMatchObject({ name: 'Nutella', novaGroup: 3, stale: false, foodCategory: 'general' });
    expect(p.nutriments!.sugars).toBe(56.3);
  });

  it('history keeps photo and typed scans and updates in place', () => {
    const id = recordScan(db, { method: 'typed', ingredientsRaw: 'Water, Glycerin', useType: 'leave-on' });
    recordScan(db, { method: 'barcode', barcode: '3017620422003', name: 'Nutella', ingredientsRaw: 'Sugar, palm oil', useType: 'ingested', source: 'OFF' });
    updateScan(db, id, { method: 'typed', ingredientsRaw: 'Water, Glycerin, BHA', useType: 'leave-on', name: 'My cream' });
    const rows = listScans(db);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === id)).toMatchObject({ name: 'My cream', ingredientsRaw: 'Water, Glycerin, BHA' });
  });

  it('counts repeat unknowns', () => {
    recordUnknowns(db, ['unobtainium']);
    recordUnknowns(db, ['Unobtainium']);
    expect(db.getFirstSync("SELECT seen_count FROM unknowns WHERE normalized = 'unobtainium'")).toEqual({ seen_count: 2 });
  });
});
