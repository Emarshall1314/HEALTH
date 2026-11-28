// Step 2: import flags and market status. CAS number first, names second.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';

import type { MarketUse, Route } from '../../src/engine/types';
import { fetchCached, fetchText } from '../lib/fetch';
import { casList, Seed, today } from '../lib/model';

const DATA = join(__dirname, '..', 'data');
const MANUAL = join(__dirname, '..', 'manual');

export const csvRows = (text: string, opts: object = {}) =>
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

/** "Copper (nano)": the entry covers the nanomaterial only, which shares its CAS number with the ordinary form. */
const nanoOnly = (r: AnnexRow) => /\(nano\)|\bnanomaterial|\bnano\b/i.test(`${r['Chemical name / INN'] ?? ''} ${r['Name of Common Ingredients Glossary'] ?? ''}`);

function annexKeys(r: AnnexRow) {
  return {
    cas: nanoOnly(r) ? [] : casList(r['CAS Number']),
    names: [
      r['Chemical name / INN'] ?? '',
      ...(r['Name of Common Ingredients Glossary'] ?? '').split('/'),
      ...(r['Identified INGREDIENTS or substances e.g.'] ?? '').split(','),
    ].map((x) => x.trim()).filter((x) => x.length > 2 && x.length < 120 && (!nanoOnly(r) || /nano/i.test(x))),
  };
}

function annexIds(seed: Seed, r: AnnexRow): Set<string> {
  const ids = new Set<string>();
  // Nano entries list the plain INCI names ("COLLOIDAL GOLD") but cover only the nanomaterial, which EU labels
  // must mark "(nano)". Our entries are the ordinary forms, so a nano row matches none of them.
  if (nanoOnly(r)) return ids;
  for (const cas of nanoOnly(r) ? [] : casList(r['CAS Number'])) {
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

/** Which products an entry covers. Some entries leave the product-type column blank and say it with the limit
 * ("0,0015 % Rinse-off products" for methylisothiazolinone). */
const scopeOf = (r: AnnexRow) => (r['Product Type, body parts'] ?? '').trim() || (r['Maximum concentration in ready for use preparation'] ?? '');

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
    // "Butane, if it contains >= 0.1% butadiene" (and ~350 petroleum/coal-tar rows like it) is conditional too.
    const conditional = /\b(except|unless|when used|provided that|if (?:it|they) contains?)\b/i.test(chem);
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
  // A substance can be rinse-off only under one entry (benzalkonium chloride as a hair conditioner, Annex III)
  // and allowed in any product under another (as a preservative, Annex V). It's only banned in leave-on products
  // when every entry that covers it is rinse-off only.
  const annexes = await Promise.all((['III', 'IV', 'V', 'VI'] as const).map(async (no) => ({ no, A: await annex(no) })));
  const leaveOnOkIds = new Set<string>();
  const leaveOnOkKeys = new Set<string>();
  for (const { A } of annexes) {
    for (const r of A.rows) {
      if (rinseOffOnly(scopeOf(r))) continue;
      for (const id of annexIds(seed, r)) leaveOnOkIds.add(id);
      const k = annexKeys(r);
      for (const c of k.cas) leaveOnOkKeys.add(`cas:${c}`);
      for (const n of k.names) leaveOnOkKeys.add(`name:${n.toLowerCase()}`);
    }
  }
  const refLeaveOnOk = (k: { cas: string[]; names: string[] }) => k.cas.some((c) => leaveOnOkKeys.has(`cas:${c}`)) || k.names.some((n) => leaveOnOkKeys.has(`name:${n.toLowerCase()}`));
  for (const { no, A } of annexes) {
    for (const r of A.rows) {
      const ids = annexIds(seed, r);
      const where = `${COSING_PAGE}/list/${no}`;
      const productType = scopeOf(r);
      const maxConc = (r['Maximum concentration in ready for use preparation'] ?? '').trim();
      const other = `${r['Other'] ?? ''} ${r['Wording of conditions of use and warnings'] ?? ''}`;
      const keys = annexKeys(r);
      if (maxConc) seed.addRef({ ...keys, flag: { authority: 'EU Annex III-VI', classification: 'allowed with limits', route: 'dermal', detail: `Annex ${no}/${r['Reference Number']}: max ${maxConc.replace(/\s+/g, ' ').slice(0, 200)}`, as_of: A.updated, source_url: where } });
      if (no === 'III' && /0[.,]001\s*%/.test(other) && /leave[- ]on/i.test(other)) seed.addRef({ ...keys, flag: { authority: 'EU fragrance allergen', classification: 'allergen', route: 'dermal', detail: `Annex III/${r['Reference Number']}: labelled allergen`, as_of: A.updated, source_url: where } });
      if (rinseOffOnly(productType) && !refLeaveOnOk(keys)) seed.addRef({ ...keys, market: { market: 'EU', use: 'leave-on', status: 'banned', reason: `Only permitted in rinse-off products (Annex ${no}/${r['Reference Number']})`, source_url: where, as_of: A.updated } });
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
          if (!leaveOnOkIds.has(id)) seed.addMarket({ ingredient_id: id, market: 'EU', use: 'leave-on', status: 'banned', reason: `Only permitted in rinse-off products (Annex ${no}/${r['Reference Number']})`, source_url: where, as_of: A.updated });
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
  // Some delisted colours share a CAS number with one that is still approved (D&C Blue No. 3 / D&C Violet No. 2,
  // Ext. D&C Red No. 24 / FD&C Red No. 4): those are matched by name only, or the approved one would look banned.
  const approvedCas = new Set(rows.filter((r) => !/delisted/i.test(r['Status'] ?? '')).flatMap((r) => casList(r['CAS Reg No or other ID code'])));
  for (const r of rows) {
    const status = (r['Status'] ?? '').trim();
    if (!/delisted/i.test(status)) continue;
    // "Delisted" means no longer approved *as a colour additive* under that listing, not banned as an ingredient.
    // Only the synthetic certified dyes (FD&C / D&C / Ext. D&C, "formerly subject to certification") and dyes
    // delisted before 1938 have no other use, so only those count as bans. "Formerly exempt" rows are mostly
    // ordinary ingredients (cornstarch, silica, kaolin, magnesium stearate...) or colours approved under another
    // listing (cochineal -> carmine, curcumin -> turmeric). Lead acetate is the one exempt colour FDA withdrew outright.
    const colorName = (r['Color'] ?? '').trim();
    if (!/subject to certification|prior to 1938/i.test(status) && !/^lead acetate$/i.test(colorName)) continue;
    const former = r['Former use'] ?? '';
    const uses: MarketUse[] = [];
    if (/food/i.test(former)) uses.push('food');
    if (/cosmetic/i.test(former)) uses.push('leave-on', 'rinse-off');
    const cas = casList(r['CAS Reg No or other ID code']).filter((c) => !approvedCas.has(c));
    for (const use of uses) seed.addRef({ cas, names: [colorName], market: { market: 'US', use, status: 'banned', reason: `${colorName}: ${status.replace(/^delisted/i, 'delisted as a colour additive')}`, source_url: FDA_COLORS_PAGE, as_of: asOf } });
    const id = seed.resolve({ cas, names: [colorName] });
    if (!id) continue;
    for (const use of uses) {
      seed.addMarket({ ingredient_id: id, market: 'US', use, status: 'banned', reason: `${colorName}: ${status.replace(/^delisted/i, 'delisted as a colour additive')}`, source_url: FDA_COLORS_PAGE, as_of: asOf });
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
  // The list's own date, e.g. "31-Jul-26", near the top.
  const MONTHS: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
  const dm = rows.slice(0, 10).map((r) => /^(\d{1,2})-([A-Za-z]{3})-(\d{2})$/.exec((r[0] ?? '').trim())).find(Boolean);
  const listDate = dm ? `20${dm[3]}-${MONTHS[dm[2].toLowerCase()]}-${dm[1].padStart(2, '0')}` : today();
  const h = rows.findIndex((r) => r.some((c) => /^chemical$/i.test(c.trim())) && r.some((c) => /toxicity/i.test(c)));
  const col = (re: RegExp) => rows[h].findIndex((c) => re.test(c));
  const [cName, cTox, cCas, cDel] = [col(/^chemical$/i), col(/toxicity/i), col(/cas/i), col(/delist/i)];
  let n = 0;
  for (const r of rows.slice(h + 1)) {
    if (cDel >= 0 && r[cDel]?.trim()) continue;
    const name = r[cName] ?? '';
    if (/\bdelisted\b/i.test(name)) continue; // "Saccharin, sodium  Delisted January 17, 2003": no longer listed
    const tox = (r[cTox] ?? '').toLowerCase();
    const route: Route = /airborne|inhal|respirable/i.test(name) ? 'inhalation' : 'any';
    if (tox.includes('cancer')) seed.addRef({ cas: casList(r[cCas]), names: [name], flag: { authority: 'Prop 65', classification: 'cancer', route, detail: name, as_of: listDate, source_url: P65_PAGE } });
    if (/development|reproduct|female|male/.test(tox)) seed.addRef({ cas: casList(r[cCas]), names: [name], flag: { authority: 'Prop 65', classification: 'reproductive', route, detail: name, as_of: listDate, source_url: P65_PAGE } });
    const id = seed.resolve({ cas: casList(r[cCas]), names: [name] });
    if (!id) continue;
    if (tox.includes('cancer')) { seed.addFlag({ ingredient_id: id, authority: 'Prop 65', classification: 'cancer', route, detail: name, as_of: listDate, source_url: P65_PAGE }); n++; }
    if (/development|reproduct|female|male/.test(tox)) { seed.addFlag({ ingredient_id: id, authority: 'Prop 65', classification: 'reproductive', route, detail: name, as_of: listDate, source_url: P65_PAGE }); n++; }
  }
  console.log(`Prop 65: ${n} flags (list dated ${listDate})`);
  return true;
}

// ---------------------------------------------------------------- Health Canada Cosmetic Ingredient Hotlist (manual download)
const HOTLIST_PAGE = 'https://www.canada.ca/en/health-canada/services/consumer-product-safety/cosmetics/cosmetic-ingredient-hotlist-prohibited-restricted-ingredients/hotlist.html';

/** Names that are only a chemical class ("salts", "sulfates", "esters"): matching on them would ban whole groups. */
const GENERIC_NAME = /^(its |their |and |the )*(salts?|sulfates?|sulphates?|chlorides?|esters?|ethers?|acetates?|nitrates?|phosphates?|hydrochlorides?|hydrobromides?|compounds?|derivatives?|isomers?|mixtures?|preparations?|acids?|bases?|oxides?|hydroxides?|carbonates?)( and (its |their )?(salts?|esters?|ethers?))?$/i;

export function importHotlist(seed: Seed) {
  const file = join(MANUAL, 'hotlist.html');
  if (!existsSync(file)) { console.warn(`Health Canada hotlist: SKIPPED. Save ${HOTLIST_PAGE} as tools/manual/hotlist.html`); return false; }
  const html = readFileSync(file, 'utf8');
  const asOf = /dcterms.modified"[^>]*content="(\d{4}-\d{2}-\d{2})/.exec(html)?.[1] ?? /(20\d\d-\d\d-\d\d)/.exec(html)?.[1] ?? today();
  const tables = html.match(/<table[\s\S]*?<\/table>/g) ?? [];
  const rowsOf = (t: string) => (t.match(/<tr[\s\S]*?<\/tr>/g) ?? []).map((r) => (r.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/g) ?? []).map(decode));
  const keysOf = (name: string, casCell: string, synonyms: string) => ({
    cas: casList(casCell),
    names: [name.replace(/\s*\([^)]*\)\s*$/, ''), name.replace(/,? and its salts.*$/i, ''), ...synonyms.split(/;|,(?![^(]*\))/).map((x) => x.trim())]
      .filter((x) => x.length > 2 && !/^see\b/i.test(x) && !GENERIC_NAME.test(x)),
  });
  let banned = 0, restricted = 0, leaveOnBans = 0, purityOnly = 0;
  // A row listing many CAS numbers ("Boric acid and its salts": 11) can carry one another list uses for an
  // unrelated substance (68130-12-1 is PEG-5 DEDM hydantoin in CosIng). There, a CAS match must share a word.
  const STOP = new Set(['acid', 'and', 'its', 'salts', 'the', 'with', 'compounds', 'of', 'sodium', 'potassium', 'calcium']);
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
  const idsFor = (keys: { cas: string[]; names: string[] }) => {
    const byName = seed.resolveAll({ names: keys.names });
    const rowWords = new Set(keys.names.flatMap((n) => [...words(n)]));
    for (const id of seed.resolveAll({ cas: keys.cas })) {
      const name = seed.ingredients.get(id)?.canonical_name ?? '';
      if (keys.cas.length <= 3 || [...words(name)].some((w) => rowWords.has(w))) byName.add(id);
    }
    return byName;
  };

  // Table 1: prohibited in all cosmetics. Columns: ingredient, CAS, synonyms.
  for (const cells of rowsOf(tables[0] ?? '')) {
    if (cells.length < 2 || /^ingredient$/i.test(cells[0]) || !cells[0]) continue;
    const keys = keysOf(cells[0], cells[1] ?? '', cells[2] ?? '');
    for (const use of ['leave-on', 'rinse-off'] as MarketUse[]) {
      const market = { market: 'CA' as const, use, status: 'banned' as const, reason: `Prohibited in cosmetics (Health Canada Cosmetic Ingredient Hotlist): ${cells[0]}`, source_url: HOTLIST_PAGE, as_of: asOf };
      seed.addRef({ ...keys, market });
      for (const id of idsFor(keys)) seed.addMarket({ ingredient_id: id, ...market });
    }
    banned++;
  }

  // Table 2: restricted. A substance's row has name, CAS, synonyms, conditions, max concentration, warnings;
  // its further conditions ("b) ...") follow in short continuation rows.
  type Entry = { name: string; cas: string; syn: string; conditions: string[] };
  const entries: Entry[] = [];
  for (const cells of rowsOf(tables[1] ?? '')) {
    if (/^(chemical|ingredient information)$/i.test(cells[0] ?? '')) continue;
    const isMain = cells.length >= 4 && cells[0] && !/^[a-z]\)\s/.test(cells[0]);
    if (isMain) entries.push({ name: cells[0], cas: cells[1] ?? '', syn: cells[2] ?? '', conditions: [cells.slice(3).join(' ')] });
    else if (entries.length) entries[entries.length - 1].conditions.push(cells.join(' '));
  }
  for (const e of entries) {
    const text = e.conditions.join(' ').replace(/\s+/g, ' ').trim();
    if (/^see\b/i.test(text)) continue; // cross-reference to another entry
    // Purity specifications for manufacturers (glycerin's DEG limit, butadiene in butane, no isolated cannabinoids in
    // hemp) say what the raw material must be, not where the ingredient may be used: they aren't restrictions.
    if (/impurit|raw material used|pharmacopoeia|w\/w of 1,3-butadiene|must not contain an isolated or concentrated/i.test(text)) { purityOnly++; continue; }
    const keys = keysOf(e.name, e.cas, e.syn);
    // "Retinol and its esters": every entry it names (retinol, retinyl palmitate...), not just the first.
    const ids = idsFor(keys);
    const summary = text.slice(0, 220);
    const flag = { authority: 'Health Canada hotlist', classification: 'restricted', route: 'dermal' as const, detail: `${e.name}: ${summary}`, as_of: asOf, source_url: HOTLIST_PAGE };
    seed.addRef({ ...keys, flag });
    for (const id of ids) seed.addFlag({ ingredient_id: id, ...flag });
    const noLeaveOn = /not permitted in leave-on/i.test(text);
    if (noLeaveOn) {
      const market = { market: 'CA' as const, use: 'leave-on' as MarketUse, status: 'banned' as const, reason: `Not permitted in leave-on cosmetics (Health Canada hotlist): ${e.name}`, source_url: HOTLIST_PAGE, as_of: asOf };
      seed.addRef({ ...keys, market });
      for (const id of ids) seed.addMarket({ ingredient_id: id, ...market });
      leaveOnBans++;
    }
    for (const use of (noLeaveOn ? ['rinse-off'] : ['leave-on', 'rinse-off']) as MarketUse[]) {
      const market = { market: 'CA' as const, use, status: 'restricted' as const, reason: `Restricted (Health Canada hotlist): ${summary}`, source_url: HOTLIST_PAGE, as_of: asOf };
      seed.addRef({ ...keys, market });
      for (const id of ids) seed.addMarket({ ingredient_id: id, ...market });
    }
    restricted++;
  }
  console.log(`Health Canada hotlist: ${banned} prohibited, ${restricted} restricted (${leaveOnBans} not allowed in leave-on, ${purityOnly} purity specs left out), as of ${asOf}`);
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
