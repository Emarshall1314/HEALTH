// How well does the app read real label photos? For each product: Google's reading of the shopper's photo
// (kept by Open Food Facts) goes through the app's own steps (find the list, take the text in the box, parse,
// match), and the ingredients found are compared with the list typed by hand on Open Food Facts.
//   npx tsx tools/ocr-eval/run.ts <candidates.jsonl> [--limit 2000] [--show 20] [--lang en]
// candidates: one {code, lc, imgid, text} per line (tools/ocr-eval/README.md says how to make one).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';

import { SqliteStore } from '../../src/data/sqliteStore';
import { languageSections } from '../../src/engine/headings';
import { match } from '../../src/engine/match';
import { parse } from '../../src/engine/parse';
import type { MatchResult } from '../../src/engine/types';
import { findRegion, linesOf, textInBox } from '../../src/scan/findRegion';
import { fetchCached } from '../lib/fetch';
import { fromVision, type VisionResponse } from '../../src/scan/vision';

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const limit = Number(opt('limit') ?? 1e9);
const offset = Number(opt('offset') ?? 0);
// --fetch-only: just download the readings into the cache (for pulling a big set in chunks).
const fetchOnly = args.includes('--fetch-only');
const workers = Number(opt('workers') ?? 6);
const show = Number(opt('show') ?? 0);
const lang = opt('lang');
const outFile = opt('out') ?? join(__dirname, '..', 'out', 'ocr-eval.jsonl');
const store = new SqliteStore(new DatabaseSync(join(__dirname, '..', '..', 'assets', 'seed.db'), { readOnly: true }));

interface Cand { code: string; lc: string; imgid: string; text: string; src?: 'obf' }
const cands: Cand[] = readFileSync(args[0], 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Cand)
  .filter((c) => !lang || c.lc === lang).slice(offset, offset + limit);

const folder = (code: string) => (code.length > 8 ? code.replace(/^(\d{3})(\d{3})(\d{3})(\d+)$/, '$1/$2/$3/$4') : code);
const leaves = (ms: MatchResult[]): MatchResult[] => ms.flatMap((m) => (m.children.length && (m.children.some((c) => c.ingredient) || !m.ingredient) ? leaves(m.children) : [m]));
const ids = (text: string) => {
  const ls = leaves(match(parse(text).items, store));
  return { all: ls.length, ids: new Set(ls.filter((m) => m.ingredient).map((m) => m.ingredient!.id)) };
};

/** The Google Vision reading of the photo, stored compressed (most of Open Food Facts) or not (most of Open Beauty Facts). */
function reading(c: Cand): Promise<Buffer> {
  const base = `https://images.${c.src === 'obf' ? 'openbeautyfacts' : 'openfoodfacts'}.org/images/products/${folder(c.code)}/${c.imgid}`;
  return fetchCached(`${base}.json.gz`, { ext: 'json.gz', retries: 2, minDelayMs: 0 }).then((b) => gunzipSync(b))
    .catch(() => fetchCached(`${base}.json`, { ext: 'json', retries: 2, minDelayMs: 0 }));
}

export interface Row { code: string; lc: string; src?: string; truth: number; region: boolean; app: number; whole: number; extra: number; appText: string; truthText: string }

async function one(c: Cand): Promise<Row | null> {
  if (fetchOnly) { await reading(c).catch(() => null); return null; }
  let v: VisionResponse;
  try {
    v = JSON.parse((await reading(c)).toString('utf8'));
  } catch { return null; }
  const r = fromVision(v);
  if (!r) return null;
  const truth = ids(c.text);
  if (truth.ids.size < 2) return null; // the typed list itself isn't recognisable: nothing to compare with
  const region = findRegion(r.blocks, r.width, r.height, 'label');
  const lines = linesOf(r.blocks);
  const appText = region ? textInBox(lines, region, r.width, r.height) : '';
  const hit = (s: Set<string>) => [...truth.ids].filter((x) => s.has(x)).length;
  // A label in several languages: the review screen offers each section and you pick yours.
  const pick = (text: string) => [text, ...languageSections(text)].map((t) => ids(t).ids).reduce((a, b) => (hit(b) > hit(a) ? b : a));
  const app = pick(appText);
  const whole = pick(r.blocks.map((b) => b.text).join('\n'));
  return { code: c.code, lc: c.lc, ...(c.src && { src: c.src }), truth: truth.ids.size, region: !!region, app: hit(app), whole: hit(whole), extra: [...app].filter((x) => !truth.ids.has(x)).length, appText, truthText: c.text };
}

if (require.main === module) void (async () => {
  const rows: Row[] = [];
  let next = 0;
  let done = 0;
  await Promise.all(Array.from({ length: workers }, async () => {
    while (next < cands.length) {
      const c = cands[next++];
      const r = await one(c);
      if (r) rows.push(r);
      if (++done % 1000 === 0) process.stderr.write(`${done} `);
    }
  }));
  if (fetchOnly) { console.log(`\nfetched ${cands.length} readings (from ${offset})`); return; }
  writeFileSync(outFile, rows.map((r) => JSON.stringify(r)).join('\n'));
  const sum = (f: (r: Row) => number, rs = rows) => rs.reduce((a, r) => a + f(r), 0);
  const pct = (a: number, b: number) => `${((100 * a) / Math.max(1, b)).toFixed(1)}%`;
  const report = (label: string, rs: Row[]) => {
    const t = sum((r) => r.truth, rs);
    console.log(`${label.padEnd(8)} ${String(rs.length).padStart(5)} labels | list found ${pct(rs.filter((r) => r.region).length, rs.length)} | ingredients read: app ${pct(sum((r) => r.app, rs), t)}, whole photo ${pct(sum((r) => r.whole, rs), t)} | extras per label ${(sum((r) => r.extra, rs) / Math.max(1, rs.length)).toFixed(2)} | labels >=90% ${pct(rs.filter((r) => r.app >= 0.9 * r.truth).length, rs.length)}`);
  };
  console.log(`\n${cands.length} candidates, ${rows.length} usable`);
  report('all', rows);
  if (rows.some((r) => r.src === 'obf')) { report('food', rows.filter((r) => r.src !== 'obf')); report('beauty', rows.filter((r) => r.src === 'obf')); }
  for (const l of [...new Set(rows.map((r) => r.lc))].sort((a, b) => rows.filter((r) => r.lc === b).length - rows.filter((r) => r.lc === a).length).slice(0, 8)) report(l, rows.filter((r) => r.lc === l));
  // Where the app lost most against what the photo had.
  const worst = rows.filter((r) => r.whole - r.app >= 3).sort((a, b) => (b.whole - b.app) / b.truth - (a.whole - a.app) / a.truth);
  console.log(`\nlabels where the box lost 3+ ingredients the photo had: ${worst.length}`);
  for (const r of worst.slice(0, show)) console.log(`\n--- ${r.code} [${r.lc}] app ${r.app}/${r.truth}, photo ${r.whole}\nAPP: ${r.appText.slice(0, 300).replace(/\n/g, ' | ')}\nTRUTH: ${r.truthText.slice(0, 300)}`);
})();
