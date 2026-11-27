// Step 2: import flags and market status. CAS number first, names second.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';

import type { MarketUse, Route } from '../../src/engine/types';
import { fetchCached, fetchText } from '../lib/fetch';
import { casList, Seed, today } from '../lib/model';

const DATA = join(__dirname, '..', 'data');
const MANUAL = join(__dirname, '..', 'manual');

const csvRows = (text: string, opts: object = {}) =>
  parseCsv(text, { relax_column_count: true, relax_quotes: true, skip_empty_lines: true, bom: true, ...opts }) as string[][];

const decode = (s: string) =>
  s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#039;|&#39;/g, "'")
    .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- IARC
const IARC_PAGE = 'https://monographs.iarc.who.int/list-of-classifications';
const IARC_DATA = 'https://webapi.iarc.who.int/loc/loc.app.js';
// Entries about exposures or contexts, not a substance you'd find on a label.
const IARC_CONTEXT = /\b(associated with|in alcoholic beverages|consumption of|exposure|occupational|manufactur|industry|production|working|smoking|tobacco|combustion|emissions?|fumes?|dust|night shift|infection|radiation|radionuclides?|mixtures?)\b/i;

export async function importIarc(seed: Seed) {
  // The list page renders a table from this script, which embeds the data as an array literal.
  // We read it as data with a regex; the script is never executed.
  const js = await fetchText(IARC_DATA);
  const routes = csvRows(readFileSync(join(DATA, 'iarc_routes.csv'), 'utf8'), { from_line: 2 })
    .map(([cas, nameContains, route, note]) => ({ cas, nameContains, route: route as Route, note }));
  // Split on each object start, then read fields from that slice. Entries vary: some lack cas,
  // some have year:"2024 online", some carry a comment.
  const chunks = js.split(/(?=\{name:")/).slice(1);
  let n = 0, matched = 0;
  for (const chunk of chunks) {
    n++;
    const name = decode(/^\{name:"((?:[^"\\]|\\.)*)"/.exec(chunk)?.[1] ?? '');
    const group = /group:"([^"]*)"/.exec(chunk)?.[1] ?? '';
    const casArr = /cas:\[([^\]]*)\]/.exec(chunk)?.[1] ?? '';
    const volume = /volume:\[([^\]]*)\]/.exec(chunk)?.[1]?.replace(/"/g, '') ?? '';
    const year = /year:"?([^",}]+)"?/.exec(chunk)?.[1] ?? '';
    if (!['1', '2A', '2B'].includes(group)) continue;
    const cas = [...casArr.matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    const included = routes.find((r) => r.nameContains && cas.includes(r.cas) && name.toLowerCase().includes(r.nameContains.toLowerCase()));
    if (IARC_CONTEXT.test(name) && !included) continue;
    const override = included ?? routes.find((r) => !r.nameContains && cas.includes(r.cas));
    const flag = {
      authority: 'IARC', classification: `Group ${group}`, route: override?.route ?? 'any',
      detail: `${name} (Vol. ${volume}, ${year})${override ? `. ${override.note}` : ''}`,
      as_of: today(), source_url: IARC_PAGE,
    };
    seed.addRef({ cas, names: [name], flag });
    const id = seed.resolve({ cas, names: [name] });
    if (!id) { seed.unmatched.push({ source: 'IARC', name, cas: cas[0] }); continue; }
    seed.addFlag({ ingredient_id: id, ...flag });
    matched++;
  }
  console.log(`IARC: ${n} entries read, ${matched} flags on seed ingredients`);
}

// ---------------------------------------------------------------- EU CosIng annexes
const COSING_API = 'https://api.tech.ec.europa.eu/cosing20/1.0/api/annexes';
const COSING_PAGE = 'https://ec.europa.eu/growth/tools-databases/cosing/reference/annexes';

interface AnnexRow { [k: string]: string }

async function annex(no: string): Promise<{ rows: AnnexRow[]; updated: string }> {
  const text = (await fetchCached(`${COSING_API}/${no}/export-csv`, { ext: 'csv' })).toString('utf8');
  const rows = csvRows(text);
  const updated = /Last update: (\d{2})\/(\d{2})\/(\d{4})/.exec(text);
  const h = rows.findIndex((r) => r[0] === 'Reference Number');
  const header = rows[h];
  return {
    rows: rows.slice(h + 1).filter((r) => r[0]).map((r) => Object.fromEntries(header.map((k, i) => [k, r[i] ?? '']))),
    updated: updated ? `${updated[3]}-${updated[2]}-${updated[1]}` : today(),
  };
}

function annexKeys(r: AnnexRow) {
  return {
    cas: casList(r['CAS Number']),
    names: [
      r['Chemical name / INN'] ?? '',
      ...(r['Name of Common Ingredients Glossary'] ?? '').split('/'),
      ...(r['Identified INGREDIENTS or substances e.g.'] ?? '').split(','),
    ].map((x) => x.trim()).filter((x) => x.length > 2 && x.length < 120),
  };
}

function annexIds(seed: Seed, r: AnnexRow): Set<string> {
  const ids = new Set<string>();
  for (const cas of casList(r['CAS Number'])) {
    const id = seed.resolve({ cas: [cas] });
    if (id) ids.add(id);
  }
  const names = [
    ...(r['Name of Common Ingredients Glossary'] ?? '').split('/'),
    ...(r['Identified INGREDIENTS or substances e.g.'] ?? '').split(','),
  ].map((s) => s.trim()).filter((s) => s.length > 2);
  for (const n of names) {
    const id = seed.resolve({ names: [n] });
    if (id) ids.add(id);
  }
  return ids;
}

const rinseOffOnly = (productType: string) => {
  const parts = productType.split(/\n|\([a-z]\)/).map((s) => s.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => /rinse[- ]off/i.test(p));
};

export async function importCosing(seed: Seed) {
  let flags = 0, bans = 0;
  const II = await annex('II');
  for (const r of II.rows) {
    const ids = annexIds(seed, r);
    // "Petrolatum, except if the full refining history is known…" or "…when used in hair dye products"
    // is a conditional ban: record it as a restriction, not a ban.
    const chem = r['Chemical name / INN'] ?? '';
    const conditional = /\b(except|unless|when used|provided that)\b/i.test(chem);
    for (const use of ['leave-on', 'rinse-off'] as MarketUse[]) {
      seed.addRef({ ...annexKeys(r), market: {
        market: 'EU', use, status: conditional ? 'restricted' : 'banned',
        reason: conditional ? `Conditional prohibition (Annex II/${r['Reference Number']}): ${chem.replace(/\s+/g, ' ').slice(0, 160)}` : `Prohibited in cosmetics (Annex II/${r['Reference Number']})`,
        source_url: `${COSING_PAGE}/list/II`, as_of: II.updated,
      } });
    }
    for (const id of ids) {
      for (const use of ['leave-on', 'rinse-off'] as MarketUse[]) {
        seed.addMarket({
          ingredient_id: id, market: 'EU', use, status: conditional ? 'restricted' : 'banned',
          reason: conditional ? `Conditional prohibition (Annex II/${r['Reference Number']}): ${chem.replace(/\s+/g, ' ').slice(0, 160)}` : `Prohibited in cosmetics (Annex II/${r['Reference Number']})`,
          source_url: `${COSING_PAGE}/list/II`, as_of: II.updated,
        });
      }
      if (conditional) continue;
      if (/Repr/i.test(r['CMR'] ?? '')) {
        seed.addFlag({ ingredient_id: id, authority: 'EU CLP', classification: 'reproductive toxicant', route: 'any', detail: `CMR ${r['CMR']}`, as_of: II.updated, source_url: `${COSING_PAGE}/list/II` });
      }
      bans++;
    }
  }
  for (const no of ['III', 'IV', 'V', 'VI']) {
    const A = await annex(no);
    for (const r of A.rows) {
      const ids = annexIds(seed, r);
      const where = `${COSING_PAGE}/list/${no}`;
      const productType = r['Product Type, body parts'] ?? '';
      const maxConc = (r['Maximum concentration in ready for use preparation'] ?? '').trim();
      const other = `${r['Other'] ?? ''} ${r['Wording of conditions of use and warnings'] ?? ''}`;
      const keys = annexKeys(r);
      if (maxConc) seed.addRef({ ...keys, flag: { authority: 'EU Annex III-VI', classification: 'allowed with limits', route: 'dermal', detail: `Annex ${no}/${r['Reference Number']}: max ${maxConc.replace(/\s+/g, ' ').slice(0, 200)}`, as_of: A.updated, source_url: where } });
      if (no === 'III' && /0[.,]001\s*%/.test(other) && /leave[- ]on/i.test(other)) seed.addRef({ ...keys, flag: { authority: 'EU fragrance allergen', classification: 'allergen', route: 'dermal', detail: `Annex III/${r['Reference Number']}: labelled allergen`, as_of: A.updated, source_url: where } });
      if (rinseOffOnly(productType)) seed.addRef({ ...keys, market: { market: 'EU', use: 'leave-on', status: 'banned', reason: `Only permitted in rinse-off products (Annex ${no}/${r['Reference Number']})`, source_url: where, as_of: A.updated } });
      for (const id of ids) {
        if (maxConc) {
          seed.addFlag({ ingredient_id: id, authority: 'EU Annex III-VI', classification: 'allowed with limits', route: 'dermal', detail: `Annex ${no}/${r['Reference Number']}: max ${maxConc.replace(/\s+/g, ' ').slice(0, 200)}`, as_of: A.updated, source_url: where });
          flags++;
        }
        // Fragrance allergens must be labelled above 0.001% in leave-on products.
        if (no === 'III' && /0[.,]001\s*%/.test(other) && /leave[- ]on/i.test(other)) {
          seed.addFlag({ ingredient_id: id, authority: 'EU fragrance allergen', classification: 'allergen', route: 'dermal', detail: `Annex III/${r['Reference Number']}: labelled allergen`, as_of: A.updated, source_url: where });
          flags++;
        }
        if (rinseOffOnly(productType)) {
          seed.addMarket({ ingredient_id: id, market: 'EU', use: 'leave-on', status: 'banned', reason: `Only permitted in rinse-off products (Annex ${no}/${r['Reference Number']})`, source_url: where, as_of: A.updated });
          seed.addMarket({ ingredient_id: id, market: 'EU', use: 'rinse-off', status: 'restricted', reason: `Rinse-off only${maxConc ? `, max ${maxConc.replace(/\s+/g, ' ').slice(0, 80)}` : ''} (Annex ${no}/${r['Reference Number']})`, source_url: where, as_of: A.updated });
        }
      }
    }
  }
  console.log(`CosIng: ${bans} Annex II bans, ${flags} Annex III-VI flags`);
}

// ---------------------------------------------------------------- EU endocrine disruptor lists
const ED_LISTS: [string, string, string][] = [
  ['https://edlists.org/the-ed-lists/list-i-substances-identified-as-endocrine-disruptors-by-the-eu', 'identified', 'List I'],
  ['https://edlists.org/the-ed-lists/list-ii-substances-under-eu-investigation-endocrine-disruption', 'under assessment', 'List II'],
  ['https://edlists.org/the-ed-lists/list-iii-substances-identified-as-endocrine-disruptors-by-participating-national-authorities', 'under assessment', 'List III'],
];

export async function importEdLists(seed: Seed) {
  let n = 0;
  for (const [url, classification, label] of ED_LISTS) {
    const html = await fetchText(url);
    for (const row of html.match(/<tr[\s\S]*?<\/tr>/g) ?? []) {
      const cells = (row.match(/<td[\s\S]*?<\/td>/g) ?? []).map(decode);
      if (cells.length < 4) continue;
      const [name, casCell, , health] = cells;
      if (!/yes/i.test(health)) continue; // human-health evidence only
      const cleanName = name.replace(/\s*\([^)]*\)\s*$/, '');
      seed.addRef({ cas: casList(casCell), names: [cleanName], flag: { authority: 'EU ED list', classification, route: 'any', detail: `${label}: ${name}`, as_of: today(), source_url: url } });
      const id = seed.resolve({ cas: casList(casCell), names: [cleanName] });
      if (!id) { seed.unmatched.push({ source: `ED ${label}`, name, cas: casList(casCell)[0] }); continue; }
      seed.addFlag({ ingredient_id: id, authority: 'EU ED list', classification, route: 'any', detail: `${label}: ${name}`, as_of: today(), source_url: url });
      n++;
    }
  }
  console.log(`ED lists: ${n} flags`);
}

// ---------------------------------------------------------------- FDA color additives
const FDA_COLORS = 'https://www.hfpappexternal.fda.gov/scripts/fdcc/cfc/XMLService.cfm?method=downloadxls&set=ColorAdditives';
const FDA_COLORS_PAGE = 'https://www.hfpappexternal.fda.gov/scripts/fdcc/index.cfm?set=ColorAdditives';

export async function importFdaColors(seed: Seed) {
  const text = (await fetchCached(FDA_COLORS, { ext: 'csv' })).toString('utf8');
  const lines = text.split(/\r?\n/);
  const updated = /Last updated (\d+)\/(\d+)\/(\d{4})/.exec(text);
  const asOf = updated ? `${updated[3]}-${updated[1].padStart(2, '0')}-${updated[2].padStart(2, '0')}` : today();
  const start = lines.findIndex((l) => l.startsWith('CAS Reg No'));
  const rows = csvRows(lines.slice(start).join('\n'), { columns: true }) as unknown as Record<string, string>[];
  let n = 0;
  for (const r of rows) {
    const status = (r['Status'] ?? '').trim();
    if (!/delisted/i.test(status)) continue;
    const former = r['Former use'] ?? '';
    const uses: MarketUse[] = [];
    if (/food/i.test(former)) uses.push('food');
    if (/cosmetic/i.test(former)) uses.push('leave-on', 'rinse-off');
    for (const use of uses) seed.addRef({ cas: casList(r['CAS Reg No or other ID code']), names: [(r['Color'] ?? '').trim()], market: { market: 'US', use, status: 'banned', reason: `${(r['Color'] ?? '').trim()}: ${status}`, source_url: FDA_COLORS_PAGE, as_of: asOf } });
    const id = seed.resolve({ cas: casList(r['CAS Reg No or other ID code']), names: [(r['Color'] ?? '').trim()] });
    if (!id) continue;
    for (const use of uses) {
      seed.addMarket({ ingredient_id: id, market: 'US', use, status: 'banned', reason: `${(r['Color'] ?? '').trim()}: ${status}`, source_url: FDA_COLORS_PAGE, as_of: asOf });
      n++;
    }
  }
  console.log(`FDA colors: ${n} US delistings on seed ingredients`);
}

// ---------------------------------------------------------------- California Prop 65 (manual download)
const P65_PAGE = 'https://oehha.ca.gov/proposition-65/proposition-65-list';

export function importProp65(seed: Seed) {
  const file = join(MANUAL, 'p65chemicalslist.csv');
  if (!existsSync(file)) { console.warn(`Prop 65: SKIPPED. Download the CSV from ${P65_PAGE} to tools/manual/p65chemicalslist.csv`); return false; }
  const rows = csvRows(readFileSync(file, 'utf8'));
  const h = rows.findIndex((r) => r.some((c) => /^chemical$/i.test(c.trim())) && r.some((c) => /toxicity/i.test(c)));
  const col = (re: RegExp) => rows[h].findIndex((c) => re.test(c));
  const [cName, cTox, cCas, cDel] = [col(/^chemical$/i), col(/toxicity/i), col(/cas/i), col(/delist/i)];
  let n = 0;
  for (const r of rows.slice(h + 1)) {
    if (cDel >= 0 && r[cDel]?.trim()) continue;
    const name = r[cName] ?? '';
    const tox = (r[cTox] ?? '').toLowerCase();
    const route: Route = /airborne|inhal|respirable/i.test(name) ? 'inhalation' : 'any';
    if (tox.includes('cancer')) seed.addRef({ cas: casList(r[cCas]), names: [name], flag: { authority: 'Prop 65', classification: 'cancer', route, detail: name, as_of: today(), source_url: P65_PAGE } });
    if (/development|reproduct|female|male/.test(tox)) seed.addRef({ cas: casList(r[cCas]), names: [name], flag: { authority: 'Prop 65', classification: 'reproductive', route, detail: name, as_of: today(), source_url: P65_PAGE } });
    const id = seed.resolve({ cas: casList(r[cCas]), names: [name] });
    if (!id) continue;
    if (tox.includes('cancer')) { seed.addFlag({ ingredient_id: id, authority: 'Prop 65', classification: 'cancer', route, detail: name, as_of: today(), source_url: P65_PAGE }); n++; }
    if (/development|reproduct|female|male/.test(tox)) { seed.addFlag({ ingredient_id: id, authority: 'Prop 65', classification: 'reproductive', route, detail: name, as_of: today(), source_url: P65_PAGE }); n++; }
  }
  console.log(`Prop 65: ${n} flags`);
  return true;
}

// ---------------------------------------------------------------- Health Canada Cosmetic Ingredient Hotlist (manual download)
const HOTLIST_PAGE = 'https://www.canada.ca/en/health-canada/services/consumer-product-safety/cosmetics/cosmetic-ingredient-hotlist-prohibited-restricted-ingredients/hotlist.html';

export function importHotlist(seed: Seed) {
  const file = join(MANUAL, 'hotlist.html');
  if (!existsSync(file)) { console.warn(`Health Canada hotlist: SKIPPED. Save ${HOTLIST_PAGE} as tools/manual/hotlist.html`); return false; }
  const html = readFileSync(file, 'utf8');
  let banned = 0, restricted = 0;
  // Each table sits under a heading saying whether it lists prohibited or restricted ingredients.
  const parts = html.split(/(?=<h[23][^>]*>)/i);
  for (const part of parts) {
    const heading = decode(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i.exec(part)?.[1] ?? '');
    const status = /prohibit/i.test(heading) ? 'banned' : /restrict/i.test(heading) ? 'restricted' : null;
    if (!status) continue;
    for (const row of part.match(/<tr[\s\S]*?<\/tr>/g) ?? []) {
      const cells = (row.match(/<t[dh][\s\S]*?<\/t[dh]>/g) ?? []).map(decode);
      if (cells.length < 2 || /^ingredient|^substance/i.test(cells[0])) continue;
      const condition = cells.slice(2).join(' ').slice(0, 200);
      const leaveOnOnly = status === 'restricted' && /leave-on/i.test(condition) && !/rinse-off/i.test(condition);
      for (const use of ['leave-on', 'rinse-off'] as MarketUse[]) {
        if (leaveOnOnly && use === 'rinse-off') continue;
        seed.addRef({ cas: casList(cells.join(' ')), names: [cells[0]], market: { market: 'CA', use, status, reason: status === 'banned' ? 'On the Cosmetic Ingredient Hotlist (prohibited)' : `Restricted: ${condition}`, source_url: HOTLIST_PAGE, as_of: today() } });
      }
      const id = seed.resolve({ cas: casList(cells.join(' ')), names: [cells[0]] });
      if (!id) continue;
      for (const use of ['leave-on', 'rinse-off'] as MarketUse[]) {
        if (leaveOnOnly && use === 'rinse-off') continue;
        seed.addMarket({ ingredient_id: id, market: 'CA', use, status, reason: status === 'banned' ? 'On the Cosmetic Ingredient Hotlist (prohibited)' : `Restricted: ${condition}`, source_url: HOTLIST_PAGE, as_of: today() });
      }
      if (status === 'banned') banned++; else restricted++;
    }
  }
  console.log(`Health Canada hotlist: ${banned} prohibited, ${restricted} restricted`);
  return true;
}

// ---------------------------------------------------------------- curated market rows (tools/data/market_status.csv)
export function importManualMarket(seed: Seed) {
  const rows = csvRows(readFileSync(join(DATA, 'market_status.csv'), 'utf8'), { columns: true }) as unknown as Record<string, string>[];
  let n = 0;
  for (const r of rows) {
    seed.addRef({ cas: r.cas ? [r.cas] : [], names: [r.name], eNumber: r.e_number || undefined, market: {
      market: r.market as never, use: r.use as MarketUse, status: r.status as never,
      ...(r.effective_date && { effective_date: r.effective_date }), reason: r.reason, source_url: r.source_url, as_of: r.as_of,
    } });
    const id = seed.resolve({ cas: r.cas ? [r.cas] : [], eNumber: r.e_number || undefined, names: [r.name] });
    if (!id) { seed.unmatched.push({ source: 'market_status.csv', name: r.name, cas: r.cas }); continue; }
    seed.addMarket({
      ingredient_id: id, market: r.market as never, use: r.use as MarketUse, status: r.status as never,
      ...(r.effective_date && { effective_date: r.effective_date }), reason: r.reason, source_url: r.source_url, as_of: r.as_of,
    });
    n++;
  }
  console.log(`Manual market status: ${n} rows`);
}
