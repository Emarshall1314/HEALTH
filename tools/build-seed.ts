// Seed pipeline (SPEC.md "Seeding the database"). Run on your computer, never in the app:
//   npm run seed            build tools/out/seed.db from cached downloads (downloads on first run)
//   npm run seed -- --food 1500 --beauty 1500
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parse as parseCsv } from 'csv-parse/sync';

import { MIGRATIONS } from '../src/data/schema';
import { MemoryStore } from '../src/engine/memoryStore';
import { normalizeName } from '../src/engine/normalize';
import { defaultRubric } from '../src/engine/rubric';
import { scoreIngredient } from '../src/engine/scoreIngredient';
import type { EvidenceLevel, HistoryOfUse } from '../src/engine/types';
import { Seed, today } from './lib/model';
import { importCosing, importEdLists, importFdaColors, importHotlist, importIarc, importManualMarket, importProp65 } from './sources/hazards';
import { applyEvidence } from './sources/evidence';
import { enrichCas, enrichCasByName } from './sources/pubchem';
import { loadTaxonomies } from './sources/taxonomies';

const OUT = join(__dirname, 'out');
const DATA = join(__dirname, 'data');

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
}

interface Draft { id: string; drafted_at?: string; flags?: { authority: string; classification: string; route: 'oral' | 'dermal' | 'inhalation' | 'any'; source_url: string }[]; summary?: string; history_of_use?: HistoryOfUse; evidence_level?: EvidenceLevel; domains?: 'food' | 'topical' | 'both'; rubric_version: string }

/** Step 3 output (tools/draft.ts). Only provisional entries take drafts. */
function applyDrafts(seed: Seed) {
  const file = join(DATA, 'drafts.jsonl');
  if (!existsSync(file)) { console.warn('Drafts: none yet (run npm run seed:draft). Using taxonomy defaults.'); return 0; }
  let n = 0;
  for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const d = JSON.parse(line) as Draft;
    const ing = seed.ingredients.get(d.id);
    if (!ing || ing.status === 'curated') continue;
    if (d.summary) ing.summary = d.summary;
    if (d.history_of_use) ing.history_of_use = d.history_of_use;
    if (d.evidence_level) ing.evidence_level = d.evidence_level;
    if (d.domains) ing.domains = d.domains;
    // Cited flags only (draft.ts already dropped uncited ones). Marked AI-assessed in detail.
    for (const f of d.flags ?? []) {
      seed.addFlag({ ingredient_id: d.id, authority: f.authority, classification: f.classification, route: f.route, detail: 'AI-assessed, needs review', as_of: (d.drafted_at ?? today()).slice(0, 10), source_url: f.source_url });
    }
    ing.origin = 'LLM';
    n++;
  }
  console.log(`Drafts: applied ${n}`);
  return n;
}

/** Step 5 output (tools/review.ts). Curated rows always win and are never overwritten. */
function applyCurated(seed: Seed) {
  const file = join(DATA, 'curated.csv');
  if (!existsSync(file)) return 0;
  const rows = parseCsv(readFileSync(file, 'utf8'), { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  let n = 0;
  for (const r of rows) {
    const ing = seed.ingredients.get(r.id);
    if (!ing) { console.warn(`  curated.csv: unknown id ${r.id}`); continue; }
    if (r.status === 'rejected') { ing.status = 'rejected'; n++; continue; }
    ing.status = 'curated';
    if (r.history_of_use) ing.history_of_use = r.history_of_use as HistoryOfUse;
    if (r.evidence_level) ing.evidence_level = r.evidence_level as EvidenceLevel;
    if (r.domains) ing.domains = r.domains as never;
    if (r.summary) ing.summary = r.summary;
    if (r.undisclosed_mixture) ing.undisclosed_mixture = r.undisclosed_mixture === '1';
    ing.last_reviewed = r.last_reviewed || today();
    n++;
  }
  console.log(`Curated: ${n} entries`);
  return n;
}

/** Names printed on real labels that the downloaded lists lack (tools/data/synonyms.csv: text, ingredient_id, lang). */
function applySynonyms(seed: Seed) {
  const file = join(DATA, 'synonyms.csv');
  if (!existsSync(file)) return 0;
  const rows = parseCsv(readFileSync(file, 'utf8'), { columns: true, skip_empty_lines: true }) as Record<string, string>[];
  let n = 0;
  for (const r of rows) {
    if (!seed.ingredients.has(r.ingredient_id)) { console.warn(`  synonyms.csv: unknown id ${r.ingredient_id}`); continue; }
    seed.addSynonym(r.text, r.ingredient_id, r.lang && r.lang !== 'en' ? 'other-language' : 'common', r.lang || 'en');
    n++;
  }
  console.log(`Label names added: ${n}`);
  return n;
}

async function main() {
  const seed = new Seed();
  await loadTaxonomies(seed, { foodCount: arg('food', 1300), beautyCount: arg('beauty', 1300) });
  await enrichCas(seed);
  await enrichCasByName(seed);
  await importIarc(seed);
  await importCosing(seed);
  await importEdLists(seed);
  await importFdaColors(seed);
  const p65 = importProp65(seed);
  const hotlist = importHotlist(seed);
  importManualMarket(seed);
  await applyEvidence(seed);
  applyDrafts(seed);
  applyCurated(seed);
  applySynonyms(seed);

  // Every flag must cite a source and a date (Phase 2 "done when").
  const bad = [...seed.flags, ...seed.market].filter((f) => !f.source_url || !f.as_of);
  if (bad.length) throw new Error(`${bad.length} flags/market rows without source_url or as_of`);

  // ---- Step 4: score everything with the deterministic engine ----
  const store = new MemoryStore({
    ingredients: [...seed.ingredients.values()], synonyms: [...seed.synonyms.values()], flags: seed.flags, marketStatus: seed.market,
  });
  const ctx = { homeMarket: 'CA' as const, today: today() };

  // ---- Step 6: write seed.db ----
  mkdirSync(OUT, { recursive: true });
  const dbPath = join(OUT, 'seed.db');
  rmSync(dbPath, { force: true });
  const db = new DatabaseSync(dbPath);
  for (const m of MIGRATIONS) db.exec(m);
  db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
  db.exec('BEGIN');
  const insIng = db.prepare(`INSERT INTO ingredients (id, canonical_name, inci_name, e_number, cas_number, category, domains, score_ingested, score_topical, confidence,
    evidence_level, history_of_use, undisclosed_mixture, summary, status, origin, rubric_version, last_reviewed, wikidata, traits, summary_source, evidence_basis)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  // Most-used first, so rowid order is the review order.
  for (const i of [...seed.ingredients.values()].sort((a, b) => b.frequency - a.frequency)) {
    const ing = scoreIngredient(i, store, { ...ctx, useType: 'ingested' });
    const top = scoreIngredient(i, store, { ...ctx, useType: 'leave-on' });
    insIng.run(i.id, i.canonical_name, i.inci_name ?? null, i.e_number ?? null, i.cas_number ?? null, i.category, i.domains,
      i.domains === 'topical' ? null : ing.score, i.domains === 'food' ? null : top.score, ing.confidence,
      i.evidence_level, i.history_of_use, i.undisclosed_mixture ? 1 : 0, i.summary ?? null, i.status, i.origin,
      defaultRubric.version, i.last_reviewed ?? null, i.wikidata ?? null, i.traits?.length ? JSON.stringify(i.traits) : null,
      i.summary_source ?? null, i.evidence_basis ?? null);
  }
  const insSyn = db.prepare('INSERT OR IGNORE INTO synonyms (text_normalized, ingredient_id, type, lang) VALUES (?,?,?,?)');
  const insFts = db.prepare('INSERT INTO synonyms_fts (text_normalized, ingredient_id) VALUES (?,?)');
  // English names first: where a word means different things in two languages, the English one wins (lookups take the first row).
  const langRank = (l?: string) => (!l || l === 'en' ? 0 : l === 'xx' ? 1 : 2);
  for (const s of [...seed.synonyms.values()].sort((a, b) => langRank(a.lang) - langRank(b.lang))) {
    insSyn.run(s.text_normalized, s.ingredient_id, s.type, s.lang ?? null);
    insFts.run(s.text_normalized, s.ingredient_id);
  }
  const insFlag = db.prepare('INSERT INTO flags (ingredient_id, authority, classification, route, detail, as_of, source_url) VALUES (?,?,?,?,?,?,?)');
  for (const f of seed.flags) insFlag.run(f.ingredient_id, f.authority, f.classification, f.route, f.detail ?? null, f.as_of, f.source_url);
  const insMkt = db.prepare('INSERT INTO market_status (ingredient_id, market, use, status, effective_date, reason, source_url, as_of) VALUES (?,?,?,?,?,?,?,?)');
  for (const m of seed.market) insMkt.run(m.ingredient_id, m.market, m.use, m.status, m.effective_date ?? null, m.reason, m.source_url, m.as_of);
  // Hazard index for ingredients the app identifies later (see migration 4).
  const insRef = db.prepare(`INSERT INTO hazard_refs (key_type, key, kind, authority, classification, route, detail, market, use, status, effective_date, reason, source_url, as_of)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  let refRows = 0;
  for (const r of seed.refs) {
    const keys: [string, string][] = [
      ...r.cas.map((c): [string, string] => ['cas', c]),
      ...(r.eNumber ? [['e', r.eNumber] as [string, string]] : []),
      ...[...new Set(r.names.map((n) => normalizeName(n)))].filter((n) => n.length > 2).map((n): [string, string] => ['name', n]),
    ];
    for (const [kt, k] of keys) {
      const f = r.flag, m = r.market;
      insRef.run(kt, k, f ? 'flag' : 'market', f?.authority ?? null, f?.classification ?? null, f?.route ?? null, f?.detail ?? null,
        m?.market ?? null, m?.use ?? null, m?.status ?? null, m?.effective_date ?? null, m?.reason ?? null,
        (f ?? m)!.source_url, (f ?? m)!.as_of);
      refRows++;
    }
  }
  // Sortable build stamp (UTC): a newer build always compares greater.
  const seedVersion = new Date().toISOString().slice(0, 16).replace(/[-T:]/g, '.').replace(/\.(\d\d)\.(\d\d)$/, '.$1$2');
  const insMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
  insMeta.run('seed_version', seedVersion);
  insMeta.run('rubric_version', defaultRubric.version);
  insMeta.run('built_at', new Date().toISOString());
  db.exec('COMMIT');
  db.exec('VACUUM');
  db.close();

  // ---- report ----
  const ings = [...seed.ingredients.values()];
  const count = <T,>(xs: T[], f: (x: T) => string) => xs.reduce<Record<string, number>>((a, x) => ((a[f(x)] = (a[f(x)] ?? 0) + 1), a), {});
  const report = [
    `# Seed build ${seedVersion}`,
    '',
    `- Ingredients: **${ings.length}** (${JSON.stringify(count(ings, (i) => i.domains))})`,
    `- Status: ${JSON.stringify(count(ings, (i) => i.status))}`,
    `- Synonyms: ${seed.synonyms.size}`,
    `- Flags: ${seed.flags.length} ${JSON.stringify(count(seed.flags, (f) => f.authority))}`,
    `- Market rows: ${seed.market.length} ${JSON.stringify(count(seed.market, (m) => `${m.market} ${m.status}`))}`,
    `- With CAS: ${ings.filter((i) => i.cas_number).length}`,
    `- Hazard index rows (for ingredients identified later): ${refRows} from ${seed.refs.length} list entries`,
    `- Prop 65 imported: ${p65 ? 'yes' : 'NO (manual file missing)'}; Health Canada hotlist imported: ${hotlist ? 'yes' : 'NO (manual file missing)'}`,
    '',
    `## Unmatched source entries (${seed.unmatched.length})`,
    'Hazard-list substances that are not among the seed ingredients. Expected for most; listed for review.',
    '',
    ...seed.unmatched.slice(0, 400).map((u) => `- ${u.source}: ${u.name}${u.cas ? ` (${u.cas})` : ''}`),
  ].join('\n');
  writeFileSync(join(OUT, 'report.md'), report);
  console.log(`\nWrote ${dbPath}\n${report.split('\n').slice(0, 10).join('\n')}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
