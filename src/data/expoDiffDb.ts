import type { SQLiteDatabase } from 'expo-sqlite';

import type { DiffDb } from './seedDiff';

export function expoDiffDb(db: Pick<SQLiteDatabase, 'getAllSync' | 'getFirstSync' | 'runSync'>): DiffDb {
  return {
    all: (sql, ...p) => db.getAllSync<Record<string, unknown>>(sql, ...(p as never[])),
    get: (sql, ...p) => db.getFirstSync<Record<string, unknown>>(sql, ...(p as never[])) ?? undefined,
    run: (sql, ...p) => { db.runSync(sql, ...(p as never[])); },
  };
}
