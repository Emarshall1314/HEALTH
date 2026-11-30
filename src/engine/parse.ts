// Ingredient-list parser. Pure: string in, tree out.
import { INGREDIENT_WORDS } from './headings';
import { normalize } from './normalize';
import type { ParsedItem, ParseResult } from './types';

const LEADING_HEADERS = new RegExp(`^.*?(?<!\\p{L})(?:${INGREDIENT_WORDS})\\s*:\\s*`, 'u');
/** A second heading (another language's list). */
const LATER_HEADING = new RegExp(`(?<!\\p{L})(?:${INGREDIENT_WORDS})\\s*:`, 'u');

const MINOR_MARKERS = [
  /contains\s+(?:\d+(?:\.\d+)?\s*%|two percent)\s+or\s+less\s+of(?:\s+the\s+following)?\s*:?/g,
  /contains\s+less\s+than\s+\d+(?:\.\d+)?\s*%\s+of(?:\s+the\s+following)?\s*:?/g,
  /less\s+than\s+\d+(?:\.\d+)?\s*%\s+of\s*:?/g,
  /\d+(?:\.\d+)?\s*%\s+or\s+less\s+of\s*:?/g,
];
const MINOR_TOKEN = '\u0001';

const TAIL_BOILERPLATE = [
  /\b(?:may|can) contain(?: traces of)?\b[^.]*\.?/g,
  /\bmade (?:in|on) (?:a )?(?:factory|facility|equipment|line)\b[^.]*\.?/g,
  /\ballergy (?:advice|information)\b[^.]*\.?/g,
  /\bfor allergens,? see\b[^.]*\.?/g,
  /\bcontains:?\s+(?:milk|wheat|soy|egg|peanuts?|tree nuts?|fish|shellfish|sesame)\b[^.]*\.?$/g,
  /\bsee (?:ingredients|allergens) in bold\b[^.]*\.?/g,
];

/** Parenthetical notes that describe the parent rather than list sub-ingredients. */
const QUALIFIER = /^(i{1,3}$|iv$|vi?$|(ou|et|or|y|und|oder|o|e|and)$|to |for |from |as |added |processed |colou?r$|preservative$|\+\/-)/;

/**
 * Makeup lists shade colorants after a "+/-" marker: "[+/- CI 77491, ...]", "+/-: ...",
 * "May contain/Peut contenir (+/-): ...", "[+/- May contain: ...]". Unlike a food's "may contain nuts"
 * (cross-contact), these are real ingredients of some shades, so they are kept and scored.
 */
const SHADE_MARKER = /(?:\b(?:may contain|peut contenir|kann enthalten|puede contener|puo contenere)\b\s*(?:\/\s*(?:may contain|peut contenir)\b\s*)?)?([[(])?\s*(?:\+\s*\/\s*-|\u00b1)\s*([\])])?/;
const SHADE_TAIL = /^\s*(?:(?:may contain|peut contenir)\b(?:\s*\/\s*(?:may contain|peut contenir)\b)?)?\s*:?\s*/;

export function extractShades(text: string): { text: string; shades: string } | null {
  const m = SHADE_MARKER.exec(text);
  if (!m) return null;
  let body = m.index + m[0].length;
  body += SHADE_TAIL.exec(text.slice(body))![0].length;
  let end = text.length;
  let removeTo = text.length;
  if (m[1] && !m[2]) {
    // "[+/- ...]": the list runs to the matching bracket.
    let depth = 1;
    for (let i = body; i < text.length; i++) {
      if (text[i] === '[' || text[i] === '(') depth++;
      if (text[i] === ']' || text[i] === ')') depth--;
      if (depth === 0) { end = i; removeTo = i + 1; break; }
    }
  }
  return { text: (text.slice(0, m.index) + ' ' + text.slice(removeTo)).trim(), shades: text.slice(body, end).replace(/[.\s]+$/, '') };
}

/** "and" / "or" in the label languages we read. */
const CONNECTOR = /^(and|or|and\/or|ou|et|et\/ou|und|oder|y|o|e)$/;

const FORMULA_CODE = /^\s*[a-z]\d{5,7}\b[\s,.:]*/;

const PERCENT = /\(?\s*(\d+(?:[.,]\d+)?)\s*%\s*\)?/;

/** Split on commas/semicolons at depth 0. Unbalanced parens are closed at the end. */
export function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if ((ch === ',' || ch === ';') && depth === 0) {
      parts.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

function cleanName(s: string): string {
  return s
    .replace(/^(and|&|or|ou|et|und|y)\s+/, '') // "and" in English, French, German, Spanish
    .replace(/\s+in varying proportions\b/, '')
    .replace(/\s+(?:added\s+)?to (?:preserve|protect|maintain|retain) [a-z ]+$/, '')
    .replace(/[.:;,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseItem(raw: string, minor: boolean): ParsedItem | null {
  const text = raw.trim();

  // "emulsifier: soy lecithin" -> treat as parent "emulsifier" with one child
  const colon = /^([a-z][a-z\s-]{2,30}):\s*(.+)$/.exec(text);
  let head = text;
  let inner: string | undefined;
  const open = text.indexOf('(');
  const colonFirst = colon && (open < 0 || text.indexOf(':') < open);
  if (colonFirst) {
    head = colon[1];
    inner = colon[2];
  } else if (open >= 0) {
    // find matching close for the first open paren
    let depth = 0;
    let close = -1;
    for (let i = open; i < text.length; i++) {
      if (text[i] === '(') depth++;
      if (text[i] === ')') {
        depth--;
        if (depth === 0) {
          close = i;
          break;
        }
      }
    }
    if (close < 0) close = text.length;
    head = (text.slice(0, open) + ' ' + text.slice(close + 1)).trim();
    inner = text.slice(open + 1, close);
  }

  // Percent is read from the head only, so "filling (hazelnuts 13%)" keeps 13% on hazelnuts.
  let percent: number | undefined;
  const pm = PERCENT.exec(head);
  if (pm) {
    percent = Number(pm[1].replace(',', '.'));
    head = head.slice(0, pm.index) + ' ' + head.slice(pm.index + pm[0].length);
  } else if (inner !== undefined && /^\s*\d+(?:[.,]\d+)?\s*%\s*$/.test(inner)) {
    // "sunflower oil (24%)"
    percent = Number(inner.replace('%', '').replace(',', '.').trim());
    inner = undefined;
  }

  const name = cleanName(head);
  const children: ParsedItem[] = [];
  if (inner !== undefined) {
    for (const part of splitTopLevel(inner.replace(/,\s*and\s+/g, ', '))) {
      if (QUALIFIER.test(part.trim())) continue;
      const child = parseItem(part, minor);
      if (child) children.push(child);
    }
  }

  // "(e322)" or "(ci 77891)" alone in parens is an identifier, not a sub-list
  if (children.length === 1 && children[0].children.length === 0 && /^(e\s?\d{3,4}[a-f]?|ci\s?\d{5})$/.test(children[0].name)) {
    const id = children[0].name;
    return { raw: raw.trim(), name: name ? `${name} ${id}` : id, ...(percent !== undefined && { percent }), ...(minor && { minor }), children: [] };
  }

  if (!name && children.length === 0) return null;
  if (!name && children.length > 0) {
    // "(sugar, cocoa)" with no head: promote
    return { raw: raw.trim(), name: children.map((c) => c.name).join(', '), ...(percent !== undefined && { percent }), ...(minor && { minor }), children };
  }
  return { raw: raw.trim(), name, ...(percent !== undefined && { percent }), ...(minor && { minor }), children };
}

/**
 * Many cosmetics (and their database entries) list one ingredient per line with no commas.
 * Then a line break is the separator; otherwise it is just where the text wrapped.
 */
export function linesToCommas(text: string): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const commas = (text.match(/[,;]/g) ?? []).length;
  if (lines.length < 4 || commas > lines.length / 3) return text;
  return lines.map((l, i) => (i < lines.length - 1 && !/-$/.test(l) ? l.replace(/[.,;]+$/, '') : l))
    .reduce((acc, l, i, all) => (i === 0 ? l : /-$/.test(all[i - 1]) ? acc + l : /:$/.test(all[i - 1]) ? `${acc} ${l}` : `${acc}, ${l}`), '');
}

/** "May contain" followed by colorants is a makeup shade list, not a food's cross-contact warning. */
const COLORANT = /^(?:ci \d{5}|e1[0-8]\d\b)|\b(?:iron oxides?|titanium dioxide|mica|ultramarines?|carmine|lake|chromium (?:oxide|hydroxide)|manganese violet|bismuth oxychloride|ferric (?:ferrocyanide|ammonium ferrocyanide)|zinc oxide|tin oxide)\b/;

export function parse(labelText: string): ParseResult {
  let text = normalize(linesToCommas(labelText));
  const shade = extractShades(text);
  if (shade) text = shade.text;

  const mayContain: string[] = [];
  const mc = /\b(?:may|can) contain(?: traces of)?:?\s*([^.]*)/.exec(text);
  if (mc) {
    const list = mc[1].replace(/^\/[^:,]*[:,]\s*/, '').replace(/\(\+\/-\)\s*:?/g, '').replace(/^:\s*/, '');
    for (const p of splitTopLevel(list.replace(/\s+(?:and|or)\s+/g, ', '))) {
      const n = cleanName(p);
      if (n) mayContain.push(n);
    }
  }
  const colourList = mayContain.length > 0 && mayContain.filter((n) => COLORANT.test(n)).length / mayContain.length >= 0.6;
  const shadeNames = colourList ? mayContain.splice(0) : [];
  for (const re of TAIL_BOILERPLATE) text = text.replace(re, ' ');

  // "Active ingredients: X. Inactive ingredients: Y" is one list
  text = text.replace(/\.?\s*\b(?:inactive|other) ingredients\s*:/g, ',');
  const hadHeader = LEADING_HEADERS.test(text);
  text = text.replace(LEADING_HEADERS, '').replace(/^(ingredients?|inci)\s*[,-]\s*/, '');
  // No "Ingredients:" header: it may be cut off at the edge of the photo ("... handkrem. Ingredi ua, coco-caprylate,").
  // A word starting "ingred" (or "inci") with a list right after it starts the list; the text before is the product name.
  if (!hadHeader) {
    const cut = /\b(?:ingr[eé]d[a-zé]{0,9}|inci)\b\s*[:.]?\s*(?=[^.]{0,60},[^.]{0,60},)/.exec(text);
    if (cut && cut.index > 0) text = text.slice(cut.index + cut[0].length);
  }
  // Formula / batch codes printed with the list ("G684942 INGREDIENTS:", "INGREDIENTS G684942, ISODODECANE"): not ingredients.
  text = text.replace(FORMULA_CODE, '').replace(/^(?:ingredients?|inci)\b[\s,:-]*/, '').replace(FORMULA_CODE, '');
  // A second header means a second language: keep the first section (the UI lets you pick another).
  const second = LATER_HEADING.exec(text);
  if (second) text = text.slice(0, second.index);

  const notes: string[] = [];
  const kept: string[] = [];
  splitSentences(text).forEach((sentence, i) => {
    const named = /^([a-z][a-z &'-]{2,30}):\s*(.+)$/.exec(sentence);
    if (named && !/^contains?\b/.test(named[1]) && named[2].includes(',')) {
      kept.push(`${named[1]} (${named[2]})`);
    } else if (i === 0 || MINOR_MARKERS.some((re) => { re.lastIndex = 0; return re.test(sentence); }) || (kept.length > 0 && listLike(sentence))) {
      // The first sentence, a "Contains 2% or less of: ..." continuation, or more list after a full stop that was
      // really a comma (an OCR slip: "Glyceryl Stearate Citrate. Betaine, Oryza Sativa Starch, ...").
      kept.push(sentence);
    } else {
      notes.push(sentence);
    }
  });
  text = kept.join(', ');

  for (const re of MINOR_MARKERS) text = text.replace(re, `, ${MINOR_TOKEN}, `);
  // a trailing ", and x" at top level becomes a separate item
  text = text.replace(/,\s*and\s+/g, ', ');
  text = text.replace(/\.\s*$/, '').trim();

  const items: ParsedItem[] = [];
  let minor = false;
  for (const part of splitTopLevel(text)) {
    if (part.includes(MINOR_TOKEN)) {
      minor = true;
      const rest = part.replace(MINOR_TOKEN, '').trim();
      if (!rest) continue;
    }
    const item = parseItem(part.replace(MINOR_TOKEN, ''), minor);
    // A lone connector left by a bilingual or badly punctuated list ("sodium chloride, ou titanium dioxide").
    if (item && item.name !== '.' && !(item.children.length === 0 && CONNECTOR.test(item.name))) items.push(item);
  }
  const shadeParts = [...(shade ? splitTopLevel(shade.shades.replace(/,\s*and\s+/g, ', ')) : []), ...shadeNames];
  if (shadeParts.length) {
    for (const part of shadeParts) {
      const item = parseItem(part, true);
      const mark = (x: ParsedItem): ParsedItem => ({ ...x, shade: true, children: x.children.map(mark) });
      if (item) items.push(mark(item));
    }
  }
  return { items, mayContain, notes };
}

/**
 * Split on ". " between sentences. A period after a 1–2 letter word is an
 * abbreviation ("s. thermophilus", "no. 3"), not a sentence end. Ignores periods inside parens.
 */
/** Reads like more of an ingredient list (several commas, short pieces), not a sentence of prose. */
function listLike(sentence: string): boolean {
  if (/^(contains?|may contain|allergens?|warnings?|cautions?|directions|how to use|store|keep|made|produced|packed|distributed|best before)\b/.test(sentence)) return false;
  const parts = sentence.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 3) return false;
  const words = parts.map((p) => p.split(/\s+/).length);
  return words.reduce((a, b) => a + b, 0) / parts.length <= 4 && Math.max(...words) <= 8;
}

export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === '.' && depth === 0 && /\s/.test(text[i + 1] ?? '') && /[a-z(]/.test(text[i + 2] ?? '')) {
      const prevWord = /([a-z0-9]+)$/.exec(cur)?.[1] ?? '';
      if (prevWord.length >= 3 || /\)$/.test(cur)) {
        out.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map((x) => x.replace(/\.$/, '').trim()).filter(Boolean);
}
