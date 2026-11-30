// Combine result files from several runs (chunks of a big set) into one report.
//   npx tsx tools/ocr-eval/report.ts tools/out/ocr-eval-*.jsonl
import { readFileSync } from 'node:fs';

import type { Row } from './run';

const rows: Row[] = process.argv.slice(2).flatMap((f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row));
const sum = (f: (r: Row) => number, rs: Row[]) => rs.reduce((a, r) => a + f(r), 0);
const pct = (a: number, b: number) => `${((100 * a) / Math.max(1, b)).toFixed(1)}%`;
const report = (label: string, rs: Row[]) => {
  const t = sum((r) => r.truth, rs);
  console.log(`${label.padEnd(8)} ${String(rs.length).padStart(6)} labels | list found ${pct(rs.filter((r) => r.region).length, rs.length)} | ingredients read: app ${pct(sum((r) => r.app, rs), t)}, whole photo ${pct(sum((r) => r.whole, rs), t)} | extras per label ${(sum((r) => r.extra, rs) / Math.max(1, rs.length)).toFixed(2)} | labels >=90% ${pct(rs.filter((r) => r.app >= 0.9 * r.truth).length, rs.length)}`);
};
report('all', rows);
report('food', rows.filter((r) => r.src !== 'obf'));
report('beauty', rows.filter((r) => r.src === 'obf'));
const langs = [...new Set(rows.map((r) => r.lc))].map((l) => [l, rows.filter((r) => r.lc === l).length] as const).sort((a, b) => b[1] - a[1]);
for (const [l] of langs.slice(0, 12)) report(l, rows.filter((r) => r.lc === l));
