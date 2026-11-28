// Ingredient-list parser. Pure: string in, tree out.
import { normalize } from './normalize';
import type { ParsedItem, ParseResult } from './types';

const LEADING_HEADERS =
  /^.*?\b(ingredients?|ingredientes|ingrediens|zutaten|ingredienti|inci|composition)\s*:\s*/;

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
const QUALIFIER = /^(i{1,3}$|iv$|vi?$|to |for |from |as |added |processed |colou?r$|preservative$|\+\/-)/;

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
    .replace(/^(and|&)\s+/, '')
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

export function parse(labelText: string): ParseResult {
  let text = normalize(labelText);

  const mayContain: string[] = [];
  const mc = /\b(?:may|can) contain(?: traces of)?:?\s*([^.]*)/.exec(text);
  if (mc) {
    const list = mc[1].replace(/^\/[^:]*:\s*/, '').replace(/\(\+\/-\)\s*:?/g, '').replace(/^:\s*/, '');
    for (const p of splitTopLevel(list.replace(/\s+(?:and|or)\s+/g, ', '))) {
      const n = cleanName(p);
      if (n) mayContain.push(n);
    }
  }
  for (const re of TAIL_BOILERPLATE) text = text.replace(re, ' ');

  // "Active ingredients: X. Inactive ingredients: Y" is one list
  text = text.replace(/\.?\s*\b(?:inactive|other) ingredients\s*:/g, ',');
  text = text.replace(LEADING_HEADERS, '').replace(/^(ingredients?|inci)\s*[,-]\s*/, '');
  // A second header means a second language: keep the first section (the UI lets you pick another).
  const second = /\b(ingredients?|ingredientes|zutaten|ingredienti|inci)\s*:/.exec(text);
  if (second) text = text.slice(0, second.index);

  const notes: string[] = [];
  const kept: string[] = [];
  splitSentences(text).forEach((sentence, i) => {
    const named = /^([a-z][a-z &'-]{2,30}):\s*(.+)$/.exec(sentence);
    if (named && !/^contains?\b/.test(named[1]) && named[2].includes(',')) {
      kept.push(`${named[1]} (${named[2]})`);
    } else if (i === 0 || MINOR_MARKERS.some((re) => { re.lastIndex = 0; return re.test(sentence); })) {
      // The first sentence, or a "Contains 2% or less of: ..." continuation, is part of the list.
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
    if (item && item.name !== '.') items.push(item);
  }
  return { items, mayContain, notes };
}

/**
 * Split on ". " between sentences. A period after a 1–2 letter word is an
 * abbreviation ("s. thermophilus", "no. 3"), not a sentence end. Ignores periods inside parens.
 */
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
