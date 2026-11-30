// After an app update, the APK may carry a newer seed.db than the one copied on first install.
// Merge it in as a diff, so your history, settings, reviewed and AI-assessed entries stay put.
import { deleteDatabaseSync, importDatabaseFromAssetAsync, openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import { BUNDLED_SEED_VERSION } from './bundledSeedVersion';
import { expoDiffDb } from './expoDiffDb';
import { applyDiff, makeDiff } from './seedDiff';

const TEMP = 'seed-bundled.db';

export async function mergeBundledSeed(db: SQLiteDatabase, onStart?: () => void | Promise<void>): Promise<boolean> {
  const current = db.getFirstSync<{ value: string }>("SELECT value FROM meta WHERE key = 'seed_version'")?.value ?? '';
  if (!(BUNDLED_SEED_VERSION > current)) return false; // versions are sortable UTC stamps
  await onStart?.(); // e.g. tell the user: the merge below holds the app up for a while
  // importDatabaseFromAssetAsync is the same copy SQLiteProvider uses for assetSource.
  await importDatabaseFromAssetAsync(TEMP, { assetId: require('../../assets/seed.db'), forceOverwrite: true });
  const bundled = openDatabaseSync(TEMP);
  try {
    const target = expoDiffDb(db);
    const diff = makeDiff(target, expoDiffDb(bundled));
    db.withTransactionSync(() => { applyDiff(target, diff); });
    return true;
  } finally {
    bundled.closeSync();
    deleteDatabaseSync(TEMP);
  }
}
