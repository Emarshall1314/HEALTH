// Runs the resolver in the background (app start, app back in foreground, after a scan with unknowns).
import type { SQLiteDatabase } from 'expo-sqlite';
import { useSyncExternalStore } from 'react';

import { expoDiffDb } from '../data/expoDiffDb';
import { UPDATE_MANIFEST_URL, UPDATE_PUBLIC_KEY } from '../data/updateKey';
import { checkForUpdates, settingsOf, type UpdateResult } from '../data/updates';
import { bumpDataVersion } from '../state/dataVersion';
import { activeLlmConfig } from './llm/settings';
import { resolvePending, type ResolveReport } from './resolver';

let running: Promise<ResolveReport | null> | null = null;
let last: ResolveReport | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const l of listeners) l(); };

export const lastResolveReport = () => last;

/** True while a lookup run is in progress (for "Looking up…" messages). */
export function useResolving(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => running !== null);
}

let updating = false;

/** Database update check (at most once a day; see src/data/updates.ts). */
export async function checkUpdatesInBackground(db: SQLiteDatabase, force = false): Promise<UpdateResult | null> {
  if (updating) return null;
  updating = true;
  try {
    const r = await checkForUpdates(expoDiffDb(db), { publicKey: UPDATE_PUBLIC_KEY, manifestUrl: UPDATE_MANIFEST_URL, settings: settingsOf(db), force });
    if (r.status === 'updated') bumpDataVersion();
    return r;
  } finally {
    updating = false;
  }
}

export function resolveInBackground(db: SQLiteDatabase): Promise<ResolveReport | null> {
  if (running) return running;
  running = (async () => {
    await Promise.resolve(); // let `running` be set before listeners read it
    try {
      const report = await resolvePending(db, { llm: await activeLlmConfig(db) });
      last = report;
      if (report.resolvedLocally + report.identified + report.aiAssessed + report.aiRefreshed > 0) bumpDataVersion();
      return report;
    } catch {
      return null;
    } finally {
      running = null;
      notify();
    }
  })();
  notify();
  return running;
}
