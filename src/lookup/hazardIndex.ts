// Attach flags and market rows to an ingredient identified after install, from the hazard index
// shipped in seed.db (every IARC / CosIng / ED-list / FDA / manual entry, keyed by CAS, E-number, name).
import { normalizeName } from '../engine/normalize';
import type { Flag, MarketStatus, Route } from '../engine/types';
import type { SyncDb } from '../data/sqliteStore';

type RefRow = {
  kind: 'flag' | 'market'; authority: string | null; classification: string | null; route: Route | null; detail: string | null;
  market: string | null; use: string | null; status: string | null; effective_date: string | null; reason: string | null;
  source_url: string; as_of: string;
};

export function hazardsFor(db: SyncDb, ingredientId: string, keys: { cas?: string; eNumber?: string; names: string[] }) {
  const pairs: [string, string][] = [
    ...(keys.cas ? [['cas', keys.cas] as [string, string]] : []),
    ...(keys.eNumber ? [['e', keys.eNumber] as [string, string]] : []),
    ...keys.names.map((n): [string, string] => ['name', normalizeName(n)]),
  ];
  const flags: Flag[] = [];
  const market: MarketStatus[] = [];
  const seen = new Set<string>();
  for (const [kt, k] of pairs) {
    for (const r of db.prepare('SELECT * FROM hazard_refs WHERE key_type = ? AND key = ?').all(kt, k) as RefRow[]) {
      const sig = JSON.stringify([r.kind, r.authority, r.classification, r.route, r.market, r.use, r.status]);
      if (seen.has(sig)) continue;
      seen.add(sig);
      if (r.kind === 'flag') {
        flags.push({ ingredient_id: ingredientId, authority: r.authority!, classification: r.classification!, route: r.route ?? 'any', ...(r.detail && { detail: r.detail }), as_of: r.as_of, source_url: r.source_url });
      } else {
        market.push({ ingredient_id: ingredientId, market: r.market as never, use: r.use as never, status: r.status as never, ...(r.effective_date && { effective_date: r.effective_date }), reason: r.reason ?? '', source_url: r.source_url, as_of: r.as_of });
      }
    }
  }
  return { flags, market };
}
