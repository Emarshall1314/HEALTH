// Find the ingredient list (or nutrition table) in a photo from on-device OCR blocks, so the crop
// box starts in the right place. Pure: blocks in, rectangle out. You can still adjust the box.
import { fold, INGREDIENT_WORD } from '../engine/headings';

export interface Box { left: number; top: number; right: number; bottom: number }
/** A recognised line; `block` (its block's index in the reader's output) keeps columns apart. */
export interface TextLineLike { text: string; frame: Box; block?: number }
/** A block of text as the reader returns it; `lines` (when given) lets sideways or upside-down text be found. */
export interface TextBlock { text: string; frame: Box; lines?: TextLineLike[] }

const INGREDIENT_HEADER = INGREDIENT_WORD; // on folded text (see fold)
const NUTRITION_HEADER = /\b(nutrition facts|valeur nutritive|nutrition information|nutrition declaration|per 100\s?(g|ml)|nahrwert|valori nutrizionali|voedingswaarde|valores nutricionales|wartosc odzywcza)/;
/** Text that ends an ingredient list: allergy statements, storage, addresses, nutrition. */
const STOPPER = /\b(nutrition|valeur nutritive|store in|keep refrigerated|best before|manufactured (for|by)|distributed by|www\.|net (wt|weight)|allergy advice|contains:)/i;

const commaDensity = (t: string) => (t.match(/[,;]/g)?.length ?? 0) / Math.max(1, t.length / 40);
const height = (b: Box) => b.bottom - b.top;
const overlapX = (a: Box, b: Box) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) / Math.max(1, Math.min(a.right - a.left, b.right - b.left));
const overlapY = (a: Box, b: Box) => Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) / Math.max(1, Math.min(height(a), height(b)));
const union = (a: Box, b: Box): Box => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });

// ---- sideways and upside-down text ----
// The reader gives each line an upright box but not its angle. Text printed up the side of a box has tall, narrow
// line boxes; which way it runs (and whether a list is upside down) shows in where its heading is.
/** Degrees the photo would need turning clockwise for this text to read upright. */
export type Turn = 0 | 90 | 180 | 270;

/** A box in the turned picture (w x h is the photo before turning). */
export function turnBox(b: Box, t: Turn, w: number, h: number): Box {
  switch (t) {
    case 90: return { left: h - b.bottom, top: b.left, right: h - b.top, bottom: b.right };
    case 180: return { left: w - b.right, top: h - b.bottom, right: w - b.left, bottom: h - b.top };
    case 270: return { left: b.top, top: w - b.right, right: b.bottom, bottom: w - b.left };
    default: return b;
  }
}
/** Back from the turned picture to the photo. */
export function unturnBox(b: Box, t: Turn, w: number, h: number): Box {
  switch (t) {
    case 90: return { left: b.top, top: h - b.right, right: b.bottom, bottom: h - b.left };
    case 180: return turnBox(b, 180, w, h);
    case 270: return { left: w - b.bottom, top: b.left, right: w - b.top, bottom: b.right };
    default: return b;
  }
}

const isTall = (l: TextLineLike) => height(l.frame) > 1.5 * (l.frame.right - l.frame.left);

/** Lines in reading order once turned: rows top to bottom (a row = lines whose middles line up), each left to right. */
function readingOrder(lines: TextLineLike[], t: Turn, w: number, h: number): TextLineLike[] {
  const placed = lines.map((l) => ({ l, b: turnBox(l.frame, t, w, h) })).sort((a, b) => (a.b.top + a.b.bottom) - (b.b.top + b.b.bottom));
  const rows: { mid: number; h: number; items: typeof placed }[] = [];
  for (const p of placed) {
    const mid = (p.b.top + p.b.bottom) / 2;
    const row = rows[rows.length - 1];
    if (row && Math.abs(mid - row.mid) < 0.5 * Math.min(row.h, height(p.b))) row.items.push(p);
    else rows.push({ mid, h: height(p.b), items: [p] });
  }
  return rows.flatMap((r) => r.items.sort((a, b) => a.b.left - b.b.left).map((p) => p.l));
}

/**
 * How well the list continues after its heading, read in this order: commas in the rest of the heading line and the
 * next few lines. The heading is the line that looks most like one ("Ingredients: sugar, …" beats "…milk ingredients.").
 * -1 when there's no heading.
 */
function afterHeading(ordered: TextLineLike[], header: RegExp): number {
  let k = -1;
  let best = -Infinity;
  ordered.forEach((l, i) => {
    const s = headingScore(l.text, header);
    if (s > best && s > -1) { best = s; k = i; }
  });
  if (k < 0) return -1;
  const head = ordered[k].text;
  const m = fold(head).match(header);
  const tail = [head.slice((m?.index ?? 0) + (m?.[0].length ?? 0)), ...ordered.slice(k + 1, k + 5).map((l) => l.text)].join(' ');
  return (tail.match(/[,;]/g)?.length ?? 0) + (tail.trim() ? 0.5 : 0);
}

/**
 * Which way these lines read. The reader lists the lines of each block in reading order, so the step from one line
 * to the next shows it: down the photo = upright, up = upside down, sideways = turned. `lines` must be in the
 * reader's order. With no such steps (one-line blocks), tall line boxes mean sideways and the heading, with the
 * list after it, settles the direction.
 */
export function turnOf(lines: TextLineLike[], w: number, h: number, header: RegExp = INGREDIENT_HEADER): Turn {
  const votes: Record<Turn, number> = { 0: 0, 90: 0, 180: 0, 270: 0 };
  let steps = 0;
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1].frame;
    const b = lines[i].frame;
    const dx = (b.left + b.right - a.left - a.right) / 2;
    const dy = (b.top + b.bottom - a.top - a.bottom) / 2;
    const size = Math.min(Math.min(height(a), a.right - a.left), Math.min(height(b), b.right - b.left)); // the line's thickness
    // Next line of the same paragraph: about one line away (a jump is a new block).
    if (Math.hypot(dx, dy) > 2.5 * Math.max(size, 1)) continue;
    const t: Turn = Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? 0 : 180) : (dx > 0 ? 90 : 270);
    votes[t] += lines[i].text.length;
    steps++;
  }
  const ranked = (Object.keys(votes).map(Number) as Turn[]).sort((p, q) => votes[q] - votes[p]);
  const total = ranked.reduce<number>((a, t) => a + votes[t], 0);
  if (steps >= 3 && votes[ranked[0]] >= 0.6 * total) return ranked[0]; // a couple of steps could be anything
  const weight = (ls: TextLineLike[]) => ls.reduce((a, l) => a + l.text.length, 0);
  const tall = weight(lines.filter(isTall));
  const pair: [Turn, Turn] = tall > weight(lines.filter((l) => !isTall(l))) ? [270, 90] : [0, 180];
  const [x, y] = pair.map((t) => afterHeading(readingOrder(lines, t, w, h), header));
  return y > x ? pair[1] : pair[0];
}

// ---- finding the list ----
/** A heading block worth anchoring on: the list after its heading (commas), with a colon a bonus. */
function headingScore(text: string, header: RegExp): number {
  const m = fold(text).match(header);
  if (!m) return -1;
  const after = text.slice((m.index ?? 0) + m[0].length);
  return (after.match(/[,;]/g)?.length ?? 0) + (/^\s*[:：]/.test(after) ? 2 : 0) + (/^\s*[.]/.test(after) ? -1 : 0);
}

export function findRegion(blocks: TextBlock[], imgW: number, imgH: number, purpose: 'label' | 'nutrition' = 'label'): Box | null {
  const usable = blocks.filter((b) => b.text.trim().length > 0);
  if (!usable.length) return null;
  const header = purpose === 'nutrition' ? NUTRITION_HEADER : INGREDIENT_HEADER;

  // Anchor: the heading block followed by the most list (not just the first that says "ingredients"),
  // else (labels only) the most comma-dense block.
  let anchor: TextBlock | undefined;
  let best = -1;
  for (const b of usable) {
    const s = headingScore(b.text, header);
    if (s > best) { best = s; anchor = b; }
  }
  if (!anchor && purpose === 'label') {
    const ranked = usable.filter((b) => (b.text.match(/,/g)?.length ?? 0) >= 3).sort((a, b) => commaDensity(b.text) * b.text.length - commaDensity(a.text) * a.text.length);
    anchor = ranked[0];
  }
  if (!anchor) return null;

  // Work in the picture turned so the anchor's text reads upright.
  const near = (b: TextBlock) => Math.max(0, Math.max(b.frame.left - anchor!.frame.right, anchor!.frame.left - b.frame.right, b.frame.top - anchor!.frame.bottom, anchor!.frame.top - b.frame.bottom));
  const anchorLines = anchor.lines?.length ? anchor.lines : [{ text: anchor.text, frame: anchor.frame }];
  // A heading on its own ("INGREDIENTS") has too little text to show its direction: include its neighbours.
  const sample = anchor.text.length < 40 ? usable.filter((b) => near(b) < Math.max(height(anchor!.frame), anchor!.frame.right - anchor!.frame.left)).flatMap((b) => b.lines?.length ? b.lines : [{ text: b.text, frame: b.frame }]) : anchorLines;
  const t = anchor.lines?.length ? turnOf(sample, imgW, imgH, header) : 0;
  const tw = t === 90 || t === 270 ? imgH : imgW;
  const th = t === 90 || t === 270 ? imgW : imgH;
  const up = usable.map((b) => ({ b, f: turnBox(b.frame, t, imgW, imgH) }));
  const a = up.find((x) => x.b === anchor)!;
  const lineCount = Math.max(1, (anchor.lines?.length ?? anchor.text.split('\n').length));
  const lineH = Math.max(8, height(a.f) / lineCount);
  let region = { ...a.f };

  // A heading on its own with the list beside it, on the same rows.
  if (anchor.text.trim().length < 25) {
    for (const x of up) {
      if (x === a) continue;
      if (overlapY(region, x.f) >= 0.5 && x.f.left >= region.left && x.f.left - region.right < lineH * 3) region = union(region, x.f);
    }
  }

  // Grow downwards through blocks that line up with it and continue the list.
  const below = up.filter((x) => x !== a && x.f.top >= a.f.top - lineH).sort((p, q) => p.f.top - q.f.top);
  for (const { b, f } of below) {
    const gap = f.top - region.bottom;
    if (gap > lineH * 2.2) break;
    if (overlapX(region, f) < 0.3) continue;
    if (purpose === 'label' && STOPPER.test(fold(b.text)) && !header.test(fold(b.text))) {
      // Keep the part of a block before an allergy line etc., but stop growing after it.
      if (commaDensity(b.text) > 0.5) region = union(region, f);
      break;
    }
    if (purpose === 'label' && commaDensity(b.text) < 0.25 && b.text.length > 25) break;
    region = union(region, f);
  }

  // A little margin so the first and last letters aren't clipped.
  const padX = (region.right - region.left) * 0.04 + 6;
  const padY = lineH * 0.6;
  const padded = {
    left: Math.max(0, region.left - padX), top: Math.max(0, region.top - padY),
    right: Math.min(tw, region.right + padX), bottom: Math.min(th, region.bottom + padY),
  };
  return unturnBox(padded, t, imgW, imgH);
}

/** The reader's blocks as lines tagged with their block, in the reader's order: what textInBox wants. */
export function linesOf(blocks: { lines: { text: string; frame: Box }[] }[]): TextLineLike[] {
  return blocks.flatMap((b, i) => b.lines.map((l) => ({ text: l.text, frame: l.frame, block: i })));
}

/**
 * The recognised lines whose centre is inside the box, in reading order. With block tags (linesOf), each block's lines
 * stay in the reader's own order and the blocks are put in order: rows top to bottom, side by side left to right, so a
 * nutrition table beside the list isn't woven into it. Without, the lines are sorted the same way. Text running
 * sideways or upside down is turned first; `w` x `h` is the photo size (needed for turned text).
 */
export function textInBox(lines: TextLineLike[], box: Box, w?: number, h?: number, purpose: 'label' | 'nutrition' = 'label'): string {
  const inside = lines.filter((l) => {
    const cx = (l.frame.left + l.frame.right) / 2, cy = (l.frame.top + l.frame.bottom) / 2;
    return cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom;
  });
  const W = w ?? Math.max(box.right, ...inside.map((l) => l.frame.right));
  const H = h ?? Math.max(box.bottom, ...inside.map((l) => l.frame.bottom));
  const t = turnOf(inside, W, H, purpose === 'nutrition' ? NUTRITION_HEADER : INGREDIENT_HEADER);
  if (!inside.length || inside.some((l) => l.block === undefined)) return readingOrder(inside, t, W, H).map((l) => l.text).join('\n');

  const groups = new Map<number, TextLineLike[]>();
  for (const l of inside) groups.set(l.block!, [...(groups.get(l.block!) ?? []), l]);
  const blocks = [...groups.values()].map((ls) => ({ ls, f: ls.map((l) => turnBox(l.frame, t, W, H)).reduce(union) }));
  blocks.sort((a, b) => a.f.top - b.f.top);
  const rows: { f: Box; items: typeof blocks }[] = [];
  for (const b of blocks) {
    const row = rows.find((r) => overlapY(r.f, b.f) >= 0.5);
    if (row) { row.items.push(b); row.f = union(row.f, b.f); } else rows.push({ f: b.f, items: [b] });
  }
  rows.sort((a, b) => a.f.top - b.f.top);
  return rows.flatMap((r) => r.items.sort((a, b) => a.f.left - b.f.left).flatMap((b) => b.ls.map((l) => l.text))).join('\n');
}
