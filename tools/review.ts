// Step 5: review by CSV round-trip.
//   npm run seed:review -- export [--limit 200]   writes tools/out/review.csv (most-used provisional entries first)
//   npm run seed:review -- import <file.csv>      merges your edits into tools/data/curated.csv
// In the CSV set `decision` to curate or reject (blank = skip) and edit any other column.
// curated.csv is committed and applied last on every build, so your review is never overwritten.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parse as parseCsv } from 'csv-parse/sync';

const OUT = join(__dirname, 'out');
const CURATED = join(__dirname, 'data', 'curated.csv');
const COLS = ['id', 'status', 'history_of_use', 'evidence_level', 'domains', 'undisclosed_mixture', 'summary', 'last_reviewed'];

const esc = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (header: string[], rows: Record<string, unknown>[]) =>
  [header.join(','), ...rows.map((r) => header.map((h) => esc(r[h])).join(','))].join('\n') + '\n';

function exportReview(limit: number) {
  const db = new DatabaseSync(join(OUT, 'seed.db'), { readOnly: true });
  // build-seed inserts most-used first, so rowid order = how likely you are to meet it.
  const rows = db.prepare(`
    SELECT i.id, i.canonical_name, i.inci_name, i.e_number, i.cas_number, i.category, i.domains, i.history_of_use, i.evidence_level,
           i.undisclosed_mixture, i.score_ingested, i.score_topical, i.confidence, i.origin, i.summary,
           (SELECT group_concat(authority || ' ' || classification || ' [' || route || ']', '; ') FROM flags f WHERE f.ingredient_id = i.id) AS flags,
           (SELECT group_concat(market || ' ' || use || ' ' || status, '; ') FROM market_status m WHERE m.ingredient_id = i.id) AS markets
    FROM ingredients i WHERE i.status = 'provisional'
    ORDER BY rowid LIMIT ?`).all(limit) as Record<string, unknown>[];
  const header = ['decision', 'id', 'canonical_name', 'inci_name', 'e_number', 'cas_number', 'category', 'domains', 'history_of_use',
    'evidence_level', 'undisclosed_mixture', 'score_ingested', 'score_topical', 'confidence', 'origin', 'flags', 'markets', 'summary'];
  const file = join(OUT, 'review.csv');
  writeFileSync(file, toCsv(header, rows.map((r) => ({ decision: '', ...r }))));
  console.log(`Wrote ${rows.length} rows to ${file}. Set "decision" to curate or reject, then import it.`);
}

function importReview(file: string) {
  const edits = parseCsv(readFileSync(file, 'utf8'), { columns: true, skip_empty_lines: true, bom: true }) as Record<string, string>[];
  const current = existsSync(CURATED)
    ? (parseCsv(readFileSync(CURATED, 'utf8'), { columns: true, skip_empty_lines: true }) as Record<string, string>[])
    : [];
  const byId = new Map(current.map((r) => [r.id, r]));
  let n = 0;
  for (const e of edits) {
    const d = (e.decision ?? '').trim().toLowerCase();
    if (d !== 'curate' && d !== 'reject') continue;
    byId.set(e.id, {
      id: e.id, status: d === 'curate' ? 'curated' : 'rejected', history_of_use: e.history_of_use, evidence_level: e.evidence_level,
      domains: e.domains, undisclosed_mixture: e.undisclosed_mixture, summary: e.summary, last_reviewed: new Date().toISOString().slice(0, 10),
    });
    n++;
  }
  writeFileSync(CURATED, toCsv(COLS, [...byId.values()]));
  console.log(`Merged ${n} decisions into ${CURATED} (${byId.size} total). Rebuild with npm run seed.`);
}

const [cmd, a1, a2] = process.argv.slice(2);
if (cmd === 'export') exportReview(a1 === '--limit' ? Number(a2) : 200);
else if (cmd === 'import' && a1) importReview(a1);
else console.log('usage: review.ts export [--limit N] | import <file.csv>');
