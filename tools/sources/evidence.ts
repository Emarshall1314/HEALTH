// Step 2b: what each ingredient is and how well it has been studied, from public data the build already has,
// with no AI. Every statement carries the source it came from.
//
// Summary ("What it is"): Open Food Facts' description (foods, additives), else PubChem's (chemicals with a CAS
// number), plus what it's used for: additive classes (OFF), technical effect (FDA Substances Added to Food), or
// functions in cosmetics (EU CosIng).
//
// Evidence level (how much study exists, not whether it's safe). An entry only ever moves up, and only on a
// documented review or listing:
//   robust   - re-evaluated by EFSA; classified by IARC; a staple food in both the French (CIQUAL) and US (USDA)
//              food composition tables
//   moderate - an authorised EU food additive; an FDA food regulation (21 CFR 172-186) or a JECFA flavouring
//              evaluation; restricted in EU cosmetics after an SCCS opinion; on Prop 65 or an EU endocrine-disruptor
//              list; a food in one national composition table
//   limited  - a FEMA GRAS flavouring; listed in the EU cosmetic ingredient inventory (CosIng)
// Also: FDA's list of substances prohibited in food (21 CFR 189) becomes US food bans.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { normalizeName } from '../../src/engine/normalize';
import type { EvidenceLevel } from '../../src/engine/types';
import { fetchJson, fetchText } from '../lib/fetch';
import { casList, today, type Seed } from '../lib/model';
import { csvRows } from './hazards';

type Lang = Record<string, string>;
type Taxonomy = Record<string, Record<string, Lang | string[] | undefined>>;
const en = (v: Lang | string[] | undefined): string | undefined => (v && !Array.isArray(v) ? (v.en ?? undefined) : undefined);

const RANK: Record<EvidenceLevel, number> = { none: 0, limited: 1, moderate: 2, robust: 3 };
interface Basis { level: EvidenceLevel; text: string; url: string }

const FDA_FOOD = 'https://www.hfpappexternal.fda.gov/scripts/fdcc/cfc/XMLService.cfm?method=downloadxls&set=FoodSubstances';
const FDA_FOOD_PAGE = 'https://www.hfpappexternal.fda.gov/scripts/fdcc/index.cfm?set=FoodSubstances';
const EU_ADDITIVES = 'https://eur-lex.europa.eu/eli/reg/2008/1333/oj';
const JECFA = 'https://apps.who.int/food-additives-contaminants-jecfa-database/';
const FEMA = 'https://www.femaflavor.org/flavor-library';
const cosingUrl = (id: string) => `https://ec.europa.eu/growth/tools-databases/cosing/details/${id}`;
const offUrl = (kind: 'ingredients' | 'additives', tag: string) => `https://world.openfoodfacts.org/facets/${kind}/${tag.replace(/^en:/, '')}`;

/** OFF descriptions write brackets as "-...-", commas as "‚", and sometimes shout the name ("MARZIPAN is"). */
export function cleanDescription(text: string, name: string): string | null {
  let t = text.replace(/‚/g, ',').replace(/(^|\s)-([^-\n]{2,120}?)-(?=[\s.,;:]|$)/g, '$1($2)').replace(/\s+/g, ' ').trim();
  // A shouted name at the start ("MARZIPAN is", "MONOSODIUM GLUTAMATE (MSG"): sentence case it.
  t = t.replace(/^([A-Z][A-Z0-9 ,'-]{3,60})(?=\s+[a-z(]|\s*\()/, (m) => m.charAt(0) + m.slice(1).toLowerCase());
  t = t.replace(/^([A-Za-z]+)\s+-\s+(is|are)\b/, '$1 $2');
  // Taxonomy housekeeping notes ("... is defined in minerals.txt").
  t = (t.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g) ?? [t]).filter((x) => !/\.txt\b|is defined in/i.test(x)).join('').trim();
  t = t.replace(/^-\s*/, '').replace(/([a-z]{2,})[A-Z]{4,}([a-z]{2,})/g, '$1$2'); // "homogeLECITHINnizing"
  name = name.replace(/\u201a/g, ',');
  if (/^(is|are)\b/.test(t)) t = `${name} ${t}`;
  if (t.length < 20) return null;
  return endSentence(firstSentences(t, 420));
}

function firstSentences(t: string, max: number): string {
  const sentences = t.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g) ?? [t];
  let out = '';
  for (const s of sentences) {
    if (out && (out + s).length > max) break;
    out += s;
  }
  return (out || t.slice(0, max)).trim();
}

const endSentence = (t: string) => (/[.!?)]$/.test(t) ? t : `${t}.`);

/** PubChem's ChEBI-style text lists every "role"; keep what it is. */
export function cleanPubchem(text: string): string {
  const kept = (text.match(/[^.]+\.(?=\s|$)/g) ?? [text]).filter((s) => !/^\s*It (has a role|is a conjugate|derives from|is functionally related|is a tautomer|contains a)/.test(s));
  return endSentence(firstSentences(kept.join('').trim(), 360));
}

const words = (list: string) => list.split(',').map((x) => x.trim().replace(/^[a-z]{2}:/, '').replace(/-/g, ' ')).filter(Boolean);
const joinUses = (xs: string[]) => [...new Set(xs.map((x) => x.toLowerCase().replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 5).join(', ');

interface FdaRow { cas: string[]; names: string[]; effect: string; regs: string[]; prohibited?: string; fema: boolean; jecfa: boolean }

async function loadFda(): Promise<FdaRow[]> {
  const text = await fetchText(FDA_FOOD, { ext: 'csv' });
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith('CAS Reg No'));
  const rows = csvRows(lines.slice(start).join('\n'), { columns: true }) as unknown as Record<string, string>[];
  const cell = (v?: string) => (v ?? '').replace(/^=T\("(.*)"\)$/, '$1').trim();
  return rows.map((r) => {
    const regCols = Object.keys(r).filter((k) => /^Reg (col|add)\d+$/.test(k));
    return {
      cas: casList(r['CAS Reg No (or other ID)']),
      // The substance name only: "Other Names" include broad terms that pull in other ingredients' uses.
      names: [(r.Substance ?? '').replace(/--\s*PROHIBITED.*$/i, '').trim()].filter((n) => n.length > 2),
      effect: (r['Used for (Technical Effect)'] ?? '').replace(/<br\s*\/?>/g, ',').replace(/&[a-z]+;/g, ' ').trim(),
      regs: regCols.map((k) => cell(r[k])).filter(Boolean),
      prohibited: cell(r['Reg prohibited189']) ? `${cell(r['Reg prohibited189'])}|${/WITH EXCEPTIONS/i.test(r.Substance ?? '') ? 'restricted' : 'banned'}` : undefined,
      fema: !!cell(r['GRAS Pub No']),
      jecfa: !!cell(r['JECFA Flavor Number']),
    };
  });
}

interface PubchemDescription { cid: number; text: string; source: string }

async function pubchemDescription(cas: string): Promise<PubchemDescription | null> {
  type Info = { CID?: number; Description?: string; DescriptionSourceName?: string };
  try {
    const j = await fetchJson<{ InformationList?: { Information?: Info[] } }>(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(cas)}/description/JSON`, { retries: 1, minDelayMs: 220 });
    const info = j.InformationList?.Information ?? [];
    const cid = info[0]?.CID;
    const usable = info.filter((i) => i.Description && i.Description.length > 40 && !/LOTUS/i.test(i.DescriptionSourceName ?? '') && !/Labor Code|according to California|Proposition 65/i.test(i.Description));
    const rank = (i: Info) => { const n = i.DescriptionSourceName ?? ''; return /ChEBI/i.test(n) ? 0 : /NCI Thesaurus/i.test(n) ? 1 : /MeSH/i.test(n) ? 2 : 3; };
    const pick = usable.sort((a, b) => rank(a) - rank(b))[0];
    return cid && pick?.Description ? { cid, text: cleanPubchem(pick.Description), source: pick.DescriptionSourceName ?? 'PubChem' } : null;
  } catch {
    return null; // not in PubChem (mixtures, extracts)
  }
}

/** An exact synonym ("sucrose" -> sugar), when the name isn't a canonical one. */
let synIndex: Map<string, Set<string>> | null = null;
function bySynonym(seed: Seed, name: string | undefined): string | undefined {
  if (!name) return undefined;
  if (!synIndex) {
    synIndex = new Map();
    for (const s of seed.synonyms.values()) { const ids = synIndex.get(s.text_normalized) ?? new Set(); ids.add(s.ingredient_id); synIndex.set(s.text_normalized, ids); }
  }
  const ids = synIndex.get(normalizeName(name));
  return ids?.size === 1 ? [...ids][0] : undefined; // ambiguous names match nothing
}

export async function applyEvidence(seed: Seed) {
  const offIng = await fetchJson<Taxonomy>('https://static.openfoodfacts.org/data/taxonomies/ingredients.json');
  const offAdd = await fetchJson<Taxonomy>('https://static.openfoodfacts.org/data/taxonomies/additives.json');
  const obfIng = await fetchJson<Taxonomy>('https://static.openbeautyfacts.org/data/taxonomies/ingredients.json');
  const fda = await loadFda();
  const asOf = today();

  const basis = new Map<string, Basis[]>();
  const uses = new Map<string, { food: string[]; cosmetic: string[] }>();
  const add = (id: string, b: Basis) => { const l = basis.get(id) ?? []; if (!l.some((x) => x.text === b.text)) l.push(b); basis.set(id, l); };
  const use = (id: string, kind: 'food' | 'cosmetic', xs: string[]) => { const u = uses.get(id) ?? { food: [], cosmetic: [] }; u[kind].push(...xs); uses.set(id, u); };
  const summary = new Map<string, { text: string; url: string }>();

  // ---- FDA Substances Added to Food ----
  let fdaMatched = 0;
  let prohibited = 0;
  for (const r of fda) {
    const [part, status] = r.prohibited?.split('|') ?? [];
    if (part) {
      seed.addRef({ cas: r.cas, names: r.names, market: { market: 'US', use: 'food', status: status as 'banned', reason: `Prohibited in human food (21 CFR ${part})`, source_url: FDA_FOOD_PAGE, as_of: asOf } });
    }
    const id = seed.resolve({ cas: r.cas, names: r.names }) ?? bySynonym(seed, r.names[0]);
    if (!id) continue;
    fdaMatched++;
    if (part) {
      seed.addMarket({ ingredient_id: id, market: 'US', use: 'food', status: status as 'banned', reason: `${r.names[0]}: prohibited in human food (21 CFR ${part})${status === 'restricted' ? ', with exceptions' : ''}`, source_url: FDA_FOOD_PAGE, as_of: asOf });
      prohibited++;
      continue;
    }
    // Direct food use only: 172/173/180 food additives, 182/184 GRAS, 181 prior-sanctioned, 73/74 colours.
    // (175-178 and 186 cover packaging and other food-contact materials.)
    const reg = r.regs.find((x) => /^18[24]\./.test(x)) ?? r.regs.find((x) => /^(17[23]|180)\./.test(x)) ?? r.regs.find((x) => /^7[34]\./.test(x)) ?? r.regs.find((x) => /^181\./.test(x));
    if (reg) {
      if (r.effect) use(id, 'food', r.effect.split(',').map((x) => x.trim()).filter(Boolean));
      const what = /^18[24]\./.test(reg) ? 'Generally recognised as safe by FDA' : /^7[34]\./.test(reg) ? 'Approved by FDA as a colour additive' : /^181\./.test(reg) ? 'Prior-sanctioned for food by FDA' : 'Approved by FDA as a food additive';
      add(id, { level: 'moderate', text: `${what} (21 CFR ${reg})`, url: FDA_FOOD_PAGE });
    }
    if (r.jecfa) add(id, { level: 'moderate', text: 'Evaluated as a flavouring by JECFA, the WHO/FAO expert committee', url: JECFA });
    else if (r.fema) add(id, { level: 'limited', text: 'Accepted as a flavouring by the FEMA expert panel (GRAS)', url: FEMA });
  }

  // ---- taxonomies, IARC / Prop 65 / ED flags ----
  const flagAuthorities = new Map<string, Set<string>>();
  for (const f of seed.flags) { const s = flagAuthorities.get(f.ingredient_id) ?? new Set(); s.add(f.authority); flagAuthorities.set(f.ingredient_id, s); }

  for (const ing of seed.ingredients.values()) {
    const auth = flagAuthorities.get(ing.id) ?? new Set();
    if (auth.has('IARC')) add(ing.id, { level: 'robust', text: 'Classified by IARC, which requires a substantial body of studies', url: 'https://monographs.iarc.who.int/list-of-classifications' });
    if (auth.has('Prop 65')) add(ing.id, { level: 'moderate', text: "Assessed for California's Proposition 65 list", url: 'https://oehha.ca.gov/proposition-65/proposition-65-list' });
    if (auth.has('EU ED list')) add(ing.id, { level: 'moderate', text: 'Assessed as a possible endocrine disruptor by EU authorities', url: 'https://edlists.org/' });

    for (const tag of ing.sourceTags) {
      const a = offAdd[tag];
      if (a) {
        const efsa = en(a.efsa_evaluation as Lang);
        const efsaUrl = en(a.efsa_evaluation_url as Lang);
        if (efsa && efsaUrl) add(ing.id, { level: 'robust', text: `Re-evaluated by EFSA${en(a.efsa_evaluation_date as Lang) ? ` (${en(a.efsa_evaluation_date as Lang)!.slice(0, 4)})` : ''}`, url: efsaUrl });
        else if (en(a.e_number as Lang)) add(ing.id, { level: 'moderate', text: `An authorised EU food additive (${ing.e_number ?? `E${en(a.e_number as Lang)}`}), approved after a safety evaluation`, url: EU_ADDITIVES });
        const classes = en(a.additives_classes as Lang);
        if (classes) use(ing.id, 'food', words(classes));
        const d = en(a.description as Lang);
        if (d && !summary.has(ing.id)) { const c = cleanDescription(d, ing.canonical_name); if (c) summary.set(ing.id, { text: c, url: offUrl('additives', tag) }); }
      }
      const f = offIng[tag];
      if (f) {
        const ciqual = en(f.ciqual_food_code as Lang);
        const usda = en(f.usda_fdc_code as Lang);
        if (ciqual && usda && ing.history_of_use === 'traditional') {
          add(ing.id, { level: 'robust', text: 'A staple food, in both the French (CIQUAL) and US (USDA) food composition tables', url: `https://fdc.nal.usda.gov/food-details/${usda}/nutrients` });
        } else if (usda) {
          add(ing.id, { level: 'moderate', text: 'A common food, in the US (USDA) food composition table', url: `https://fdc.nal.usda.gov/food-details/${usda}/nutrients` });
        } else if (ciqual) {
          add(ing.id, { level: 'moderate', text: 'A common food, in the French (CIQUAL) food composition table', url: `https://ciqual.anses.fr/#/aliments/${ciqual}` });
        }
        const classes = en(f.additives_classes as Lang);
        if (classes) use(ing.id, 'food', words(classes));
        const d = en(f.description as Lang);
        if (d && !summary.has(ing.id)) { const c = cleanDescription(d, ing.canonical_name); if (c) summary.set(ing.id, { text: c, url: offUrl('ingredients', tag) }); }
      }
      const b = obfIng[tag];
      if (b) {
        const cosing = en(b.cosing as Lang);
        const restriction = en(b.inci_restriction as Lang);
        if (cosing && restriction) add(ing.id, { level: 'moderate', text: `Restricted in EU cosmetics after a safety opinion (${restriction.split(/\s+/)[0]})`, url: cosingUrl(cosing) });
        else if (cosing) add(ing.id, { level: 'limited', text: 'Listed in the EU cosmetic ingredient inventory (CosIng)', url: cosingUrl(cosing) });
        const fns = en(b.inci_functions as Lang);
        if (fns) use(ing.id, 'cosmetic', words(fns));
      }
    }
  }

  // ---- EU CosIng data recorded on another Open Beauty Facts entry for the same substance (by CAS or any name) ----
  const obfByKey = new Map<string, string>();
  for (const [tag, e] of Object.entries(obfIng)) {
    if (!en(e.cosing as Lang)) continue;
    for (const c of casList(en(e.cas as Lang)?.replace(/\s*\/\s*/g, ';'))) if (!obfByKey.has(`cas:${c}`)) obfByKey.set(`cas:${c}`, tag);
    for (const n of Object.values((e.name as Lang | undefined) ?? {})) { const k = `name:${normalizeName(n)}`; if (!obfByKey.has(k)) obfByKey.set(k, tag); }
  }
  const namesOf = new Map<string, string[]>();
  for (const s of seed.synonyms.values()) if (s.type === 'INCI' || s.type === 'common') { const l = namesOf.get(s.ingredient_id) ?? []; l.push(s.text_normalized); namesOf.set(s.ingredient_id, l); }
  let cosingByName = 0;
  for (const ing of seed.ingredients.values()) {
    if (ing.undisclosed_mixture || ing.sourceTags.some((t) => en(obfIng[t]?.cosing as Lang))) continue;
    const keys = [...casList(ing.cas_number).map((c) => `cas:${c}`), ...[ing.canonical_name, ing.inci_name ?? ''].map((n) => `name:${normalizeName(n)}`), ...(namesOf.get(ing.id) ?? []).map((n) => `name:${n}`)];
    const tag = keys.map((k) => obfByKey.get(k)).find(Boolean);
    if (!tag) continue;
    const b = obfIng[tag];
    const cosing = en(b.cosing as Lang)!;
    const restriction = en(b.inci_restriction as Lang);
    if (restriction) add(ing.id, { level: 'moderate', text: `Restricted in EU cosmetics after a safety opinion (${restriction.split(/\s+/)[0]})`, url: cosingUrl(cosing) });
    else add(ing.id, { level: 'limited', text: 'Listed in the EU cosmetic ingredient inventory (CosIng)', url: cosingUrl(cosing) });
    const fns = en(b.inci_functions as Lang);
    if (fns) use(ing.id, 'cosmetic', words(fns));
    cosingByName++;
  }

  // ---- the same substance under another entry: CI colour <-> E-number (OFF colour_index), and tools/data/evidence_aliases.csv ----
  const sameAs: [string, string][] = [];
  for (const a of Object.values(offAdd)) {
    const ci = en(a.colour_index as Lang);
    const e = en(a.e_number as Lang);
    if (ci && e) sameAs.push([`ci-${ci.replace(/\D/g, '')}`, `e${e.toLowerCase()}`]);
  }
  for (const r of csvRows(readFileSync(join(__dirname, '..', 'data', 'evidence_aliases.csv'), 'utf8'), { columns: true }) as unknown as Record<string, string>[]) sameAs.push([r.id, r.same_as]);
  for (const [id, other] of sameAs) {
    if (!seed.ingredients.has(id) || !seed.ingredients.has(other)) continue;
    for (const b of basis.get(other) ?? []) add(id, b);
  }

  // ---- PubChem descriptions for chemicals still without one ----
  const needPubchem = [...seed.ingredients.values()].filter((i) => i.cas_number && !summary.has(i.id) && !i.undisclosed_mixture);
  let pubchem = 0;
  for (const ing of needPubchem) {
    const d = await pubchemDescription(ing.cas_number!);
    if (d) { summary.set(ing.id, { text: d.text, url: `https://pubchem.ncbi.nlm.nih.gov/compound/${d.cid}` }); pubchem++; }
  }

  for (const [id, other] of sameAs) if (seed.ingredients.has(id) && !summary.has(id) && summary.has(other)) summary.set(id, summary.get(other)!);

  // ---- group names ("parabens", "silicones", "rice") take what their members have ----
  const nameOfTag = (tag: string) => en((offIng[tag]?.name ?? obfIng[tag]?.name ?? offAdd[tag]?.name) as Lang) ?? tag.replace(/^en:/, '').replace(/-/g, ' ');
  let groups = 0;
  for (const ing of seed.ingredients.values()) {
    if (ing.undisclosed_mixture) continue;
    const childTags = [...new Set(ing.sourceTags.flatMap((t) => [...((offIng[t]?.children as string[]) ?? []), ...((obfIng[t]?.children as string[]) ?? []), ...((offAdd[t]?.children as string[]) ?? [])]))];
    if (!childTags.length) continue;
    const pageTag = ing.sourceTags[0];
    if (!summary.has(ing.id)) {
      const names = childTags.slice(0, 4).map(nameOfTag);
      summary.set(ing.id, { text: `Covers ${childTags.length} kinds, such as ${names.slice(0, -1).join(', ')}${names.length > 1 ? ' and ' : ''}${names.at(-1)}.`, url: offIng[pageTag] ? offUrl('ingredients', pageTag) : `https://world.openbeautyfacts.org/facets/ingredients/${pageTag.replace(/^en:/, '')}` });
    }
    if ((basis.get(ing.id) ?? []).length) continue;
    // Foods: kinds of it in a national composition table.
    const withCode = childTags.find((t) => en(offIng[t]?.usda_fdc_code as Lang) || en(offIng[t]?.ciqual_food_code as Lang));
    if (withCode) {
      const usda = en(offIng[withCode].usda_fdc_code as Lang);
      add(ing.id, { level: 'moderate', text: `A common food: kinds of it (such as ${nameOfTag(withCode).toLowerCase()}) are in national food composition tables`, url: usda ? `https://fdc.nal.usda.gov/food-details/${usda}/nutrients` : `https://ciqual.anses.fr/#/aliments/${en(offIng[withCode].ciqual_food_code as Lang)}` });
      groups++;
      continue;
    }
    // Others: the evidence its members have, at most "moderate" (a group isn't one well-studied substance).
    const members = childTags.map((t) => seed.byTagId(t)).filter((id): id is string => !!id && id !== ing.id && (basis.get(id) ?? []).length > 0);
    if (members.length >= 2) {
      const best = members.map((id) => basis.get(id)!.sort((x, y) => RANK[y.level] - RANK[x.level])[0]);
      const level: EvidenceLevel = best.filter((b) => RANK[b.level] >= RANK.moderate).length >= best.length / 2 ? 'moderate' : 'limited';
      const names = members.slice(0, 3).map((id) => seed.ingredients.get(id)!.canonical_name.toLowerCase());
      add(ing.id, { level, text: `A group: its members (${names.join(', ')}${members.length > 3 ? ', …' : ''}) are individually reviewed or listed`, url: best[0].url });
      groups++;
    }
  }

  // ---- foods still without a summary: what kind of food it is (OFF taxonomy parent) ----
  for (const ing of seed.ingredients.values()) {
    if (summary.has(ing.id) || ing.undisclosed_mixture) continue;
    const tag = ing.sourceTags.find((t) => offIng[t]);
    const parent = tag ? ((offIng[tag].parents as string[] | undefined) ?? [])[0] : undefined;
    if (tag && parent && offIng[parent]?.name) summary.set(ing.id, { text: `A kind of ${nameOfTag(parent).toLowerCase()}.`, url: offUrl('ingredients', tag) });
  }

  // ---- write onto the entries ----
  const counts: Record<string, number> = {};
  let withSummary = 0;
  for (const ing of seed.ingredients.values()) {
    const u = uses.get(ing.id);
    const usedFor = [
      u?.food.length ? `In food: ${joinUses(u.food)}.` : '',
      u?.cosmetic.length ? `In cosmetics: ${joinUses(u.cosmetic)}.` : '',
    ].filter(Boolean).join(' ');
    const s = summary.get(ing.id);
    if (!ing.summary && (s || usedFor)) {
      ing.summary = [s?.text, usedFor].filter(Boolean).join(' ');
      if (s) ing.summary_source = s.url;
      withSummary++;
    }
    if (ing.undisclosed_mixture) continue; // contents unknown: stays "none"
    const b = (basis.get(ing.id) ?? []).sort((x, y) => RANK[y.level] - RANK[x.level]);
    if (b.length) {
      if (RANK[b[0].level] > RANK[ing.evidence_level]) ing.evidence_level = b[0].level;
      ing.evidence_basis = JSON.stringify(b.slice(0, 4).map(({ text, url }) => ({ text, url })));
    }
    counts[ing.evidence_level] = (counts[ing.evidence_level] ?? 0) + 1;
  }
  console.log(`Evidence: CosIng via another entry ${cosingByName}, groups ${groups}`);
  console.log(`Evidence: FDA food substances matched ${fdaMatched} (${prohibited} prohibited), PubChem descriptions ${pubchem}/${needPubchem.length}, summaries ${withSummary}, levels ${JSON.stringify(counts)}`);
}
