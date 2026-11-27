// Export the database as CSV files and hand them to Android's share sheet.
import type { SQLiteDatabase } from 'expo-sqlite';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

const esc = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n') + '\n';
}

const TABLES: [string, string][] = [
  ['ingredients', 'SELECT id, canonical_name, inci_name, e_number, cas_number, category, domains, evidence_level, history_of_use, status, origin, summary, source_url, assessed_at FROM ingredients'],
  ['flags', 'SELECT ingredient_id, authority, classification, route, detail, as_of, source_url FROM flags'],
  ['market_status', 'SELECT * FROM market_status'],
  ['scans', 'SELECT id, timestamp, method, product_id AS barcode, name, brand, use_type, ingredients_raw, source FROM scans ORDER BY timestamp DESC'],
];

/** Writes one CSV per table and opens the share sheet for each, starting with the one asked for. */
export async function exportTable(db: SQLiteDatabase, table: 'ingredients' | 'flags' | 'market_status' | 'scans') {
  const sql = TABLES.find(([t]) => t === table)![1];
  const csv = toCsv(db.getAllSync<Record<string, unknown>>(sql));
  const file = new File(Paths.cache, `healthiness-${table}-${new Date().toISOString().slice(0, 10)}.csv`);
  await file.write(csv);
  await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: `Export ${table}` });
}
