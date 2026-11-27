// The subset of expo-sqlite's API the app uses, over node:sqlite, for tests.
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';

export function fakeExpoDb(path: string): SQLiteDatabase {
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

/** A fresh copy of the shipped seed.db. */
export function seedCopy(): SQLiteDatabase {
  const path = join(mkdtempSync(join(tmpdir(), 'seed-')), 'scanner.db');
  copyFileSync(join(__dirname, '../../assets/seed.db'), path);
  return fakeExpoDb(path);
}
