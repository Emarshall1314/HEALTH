// How many products use each ingredient, counted over the whole Open Food Facts / Open Beauty Facts data export
// (every product, not a sample). Each product lists its ingredients as tags, including ones the taxonomy doesn't know
// ("en:aloe-barbadensis-leaf-juice"), so this also finds common names missing from the taxonomies.
// Streams the export (nothing big is saved) and caches the counts in tools/cache/<source>_export_counts.json.
//   npx tsx tools/sources/exportCounts.ts off|obf
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

import { CACHE_DIR, USER_AGENT } from '../lib/fetch';

export type ExportSource = 'off' | 'obf';
const EXPORTS: Record<ExportSource, string> = {
  off: 'https://static.openfoodfacts.org/data/openfoodfacts-products.jsonl.gz',
  obf: 'https://static.openbeautyfacts.org/data/openbeautyfacts-products.jsonl.gz',
};
const file = (src: ExportSource) => join(CACHE_DIR, `${src}_export_counts.json`);
const namesFile = (src: ExportSource) => join(CACHE_DIR, `${src}_export_names.json`);

/** How each tag is usually written on labels ("en:peg-40-hydrogenated-castor-oil" -> "PEG-40 Hydrogenated Castor Oil"). Beauty only. */
export function exportNames(src: ExportSource): Map<string, string> | null {
  return existsSync(namesFile(src)) ? new Map(Object.entries(JSON.parse(readFileSync(namesFile(src), 'utf8')) as Record<string, string>)) : null;
}

/** Products per ingredient tag, from the cached count (null if not counted yet). */
export function exportCounts(src: ExportSource): Map<string, number> | null {
  return existsSync(file(src)) ? new Map(Object.entries(JSON.parse(readFileSync(file(src), 'utf8')) as Record<string, number>)) : null;
}

export async function countExport(src: ExportSource): Promise<Map<string, number>> {
  const res = await fetch(EXPORTS[src], { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${EXPORTS[src]}`);
  const counts = new Map<string, number>();
  let n = 0;
  const lines = createInterface({ input: Readable.fromWeb(res.body as never).pipe(createGunzip()), crlfDelay: Infinity });
  // Beauty (small export): also how each ingredient is written, from the parsed list's own text.
  const spellings = new Map<string, Map<string, number>>();
  for await (const line of lines) {
    if (src === 'obf') {
      try {
        const p = JSON.parse(line) as { ingredients?: { id?: string; text?: string }[] };
        for (const x of p.ingredients ?? []) {
          if (!x.id || !x.text || x.text.length > 120) continue;
          const m = spellings.get(x.id) ?? new Map<string, number>();
          m.set(x.text.trim(), (m.get(x.text.trim()) ?? 0) + 1);
          spellings.set(x.id, m);
        }
      } catch { /* a broken line: its tags are still counted below */ }
    }
    // Pull out just the tag list (parsing every product in full is slow).
    const i = line.indexOf('"ingredients_tags":[');
    if (i < 0) continue;
    const end = line.indexOf(']', i);
    let tags: string[];
    try { tags = JSON.parse(line.slice(i + 19, end + 1)); } catch { continue; }
    for (const t of new Set(tags)) counts.set(t, (counts.get(t) ?? 0) + 1);
    if (++n % 500000 === 0) console.log(`  ${n} products`);
  }
  // Tags on a single product are mostly typos: keep the rest.
  const kept = Object.fromEntries([...counts].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]));
  writeFileSync(file(src), JSON.stringify(kept));
  if (src === 'obf') {
    const best = Object.fromEntries([...spellings].filter(([t]) => t in kept).map(([t, m]) => [t, [...m].sort((a, b) => b[1] - a[1])[0][0]]));
    writeFileSync(namesFile(src), JSON.stringify(best));
  }
  console.log(`${src}: ${n} products with ingredients, ${Object.keys(kept).length} tags used by 2 or more`);
  return new Map(Object.entries(kept));
}

if (require.main === module) {
  const src = process.argv[2] as ExportSource;
  if (!EXPORTS[src]) { console.error('usage: tsx tools/sources/exportCounts.ts off|obf'); process.exit(1); }
  countExport(src).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
}
