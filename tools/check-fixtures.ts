// Phase 2 "done when": >= 90% of fixture ingredients match at tier 0–1 against seed.db.
//   npm run seed:check            summary + unmatched names
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { labels } from '../fixtures/labels';
import { match } from '../src/engine/match';
import { parse } from '../src/engine/parse';
import type { MatchResult } from '../src/engine/types';
import { SqliteStore } from '../src/data/sqliteStore';

const db = new DatabaseSync(join(__dirname, 'out', 'seed.db'), { readOnly: true });
const store = new SqliteStore(db);

/** Leaves are what get scored. A parent that matched itself counts as a leaf. */
function leaves(ms: MatchResult[]): MatchResult[] {
  const anyMatched = (xs: MatchResult[]): boolean => xs.some((x) => !!x.ingredient || anyMatched(x.children));
  return ms.flatMap((m) => (m.children.length && (anyMatched(m.children) || !m.ingredient) ? leaves(m.children) : [m]));
}

const byMethod: Record<string, number> = {};
const misses: string[] = [];
let total = 0, hit = 0;
for (const l of labels) {
  for (const m of leaves(match(parse(l.text).items, store))) {
    total++;
    const k = m.method ?? (m.uncertain ? 'uncertain' : 'unknown');
    byMethod[k] = (byMethod[k] ?? 0) + 1;
    if (m.ingredient) hit++;
    else misses.push(`${l.id}: "${m.item.name}"${m.uncertain ? ` (maybe ${m.uncertain.candidate.canonical_name}, ${m.uncertain.similarity.toFixed(2)})` : ''}`);
  }
}
const meta = Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
const n = (db.prepare('SELECT count(*) c FROM ingredients').get() as { c: number }).c;
const noSource = (db.prepare("SELECT count(*) c FROM flags WHERE source_url IS NULL OR source_url = '' OR as_of IS NULL OR as_of = ''").get() as { c: number }).c;
const pct = (100 * hit) / total;
console.log(`seed ${meta.seed_version}: ${n} ingredients`);
console.log(`Fixture ingredients matched at tier 0-1: ${hit}/${total} = ${pct.toFixed(1)}%  ${JSON.stringify(byMethod)}`);
console.log(`Flags without source_url/as_of: ${noSource}`);
console.log(`\nUnmatched (${misses.length}):\n  ${misses.join('\n  ')}`);
const ok = n >= 2000 && pct >= 90 && noSource === 0;
console.log(`\nPhase 2 done-when: ${ok ? 'PASS' : 'FAIL'} (>=2000 ingredients: ${n >= 2000}, >=90% match: ${pct >= 90}, all flags sourced: ${noSource === 0})`);
process.exit(ok ? 0 : 1);
