// Which scoring rules are in force: the ones bundled with the app, or newer ones from a database update.
import type { SQLiteDatabase } from 'expo-sqlite';

import { defaultRubric, type Rubric } from '../engine/rubric';
import { getSetting, setSetting } from './db';

/** -1, 0, 1 for dotted numeric versions ("1.10.0" > "1.9.2"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((x) => Number(x) || 0), pb = b.split(/[.+-]/).map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

function looksLikeRubric(r: unknown): r is Rubric {
  const x = r as Partial<Rubric>;
  return !!x && typeof x.version === 'string' && Array.isArray(x.bands) && Array.isArray(x.flag_rules) && !!x.base && !!x.severity_caps && !!x.nutrition;
}

export function activeRubric(db: Pick<SQLiteDatabase, 'getFirstSync'>): Rubric {
  const raw = getSetting(db, 'rubric_json');
  if (!raw) return defaultRubric;
  try {
    const r = JSON.parse(raw);
    return looksLikeRubric(r) && compareVersions(r.version, defaultRubric.version) > 0 ? r : defaultRubric;
  } catch {
    return defaultRubric;
  }
}

export function storeRubric(db: Pick<SQLiteDatabase, 'runSync'>, rubric: unknown) {
  if (!looksLikeRubric(rubric)) throw new Error('Update contains an invalid rubric');
  setSetting(db, 'rubric_json', JSON.stringify(rubric));
}
