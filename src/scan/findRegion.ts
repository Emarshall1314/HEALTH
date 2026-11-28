// Find the ingredient list (or nutrition table) in a photo from on-device OCR blocks, so the crop
// box starts in the right place. Pure: blocks in, rectangle out. You can still adjust the box.

export interface Box { left: number; top: number; right: number; bottom: number }
export interface TextBlock { text: string; frame: Box }

const INGREDIENT_HEADER = /\b(ingr[eé]dients?|ingredientes|ingredienti|zutaten|inci|composition|ingr[eé]dients\s*:)/i;
const NUTRITION_HEADER = /\b(nutrition facts|valeur nutritive|nutrition information|nutrition declaration|per 100\s?(g|ml)|n[äa]hrwert|valori nutrizionali)/i;
/** Text that ends an ingredient list: allergy statements, storage, addresses, nutrition. */
const STOPPER = /\b(nutrition|valeur nutritive|store in|keep refrigerated|best before|manufactured (for|by)|distributed by|www\.|net (wt|weight)|allergy advice|contains:)/i;

const commaDensity = (t: string) => (t.match(/[,;]/g)?.length ?? 0) / Math.max(1, t.length / 40);
const height = (b: Box) => b.bottom - b.top;
const overlapX = (a: Box, b: Box) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) / Math.max(1, Math.min(a.right - a.left, b.right - b.left));
const union = (a: Box, b: Box): Box => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });

export function findRegion(blocks: TextBlock[], imgW: number, imgH: number, purpose: 'label' | 'nutrition' = 'label'): Box | null {
  const usable = blocks.filter((b) => b.text.trim().length > 0);
  if (!usable.length) return null;
  const header = purpose === 'nutrition' ? NUTRITION_HEADER : INGREDIENT_HEADER;

  // Anchor: the block with the heading, else (labels only) the most comma-dense block.
  let anchor = usable.find((b) => header.test(b.text));
  if (!anchor && purpose === 'label') {
    const ranked = usable.filter((b) => (b.text.match(/,/g)?.length ?? 0) >= 3).sort((a, b) => commaDensity(b.text) * b.text.length - commaDensity(a.text) * a.text.length);
    anchor = ranked[0];
  }
  if (!anchor) return null;

  // Grow downwards through blocks that line up with it and continue the list.
  const lineH = Math.max(8, height(anchor.frame) / Math.max(1, anchor.text.split('\n').length));
  let region = { ...anchor.frame };
  const below = usable.filter((b) => b !== anchor && b.frame.top >= anchor!.frame.top - lineH).sort((a, b) => a.frame.top - b.frame.top);
  for (const b of below) {
    const gap = b.frame.top - region.bottom;
    if (gap > lineH * 2.2) break;
    if (overlapX(region, b.frame) < 0.3) continue;
    if (purpose === 'label' && STOPPER.test(b.text) && !header.test(b.text)) {
      // Keep the part of a block before an allergy line etc., but stop growing after it.
      if (commaDensity(b.text) > 0.5) region = union(region, b.frame);
      break;
    }
    if (purpose === 'label' && commaDensity(b.text) < 0.25 && b.text.length > 25) break;
    region = union(region, b.frame);
  }

  // A little margin so the first and last letters aren't clipped.
  const padX = (region.right - region.left) * 0.04 + 6;
  const padY = lineH * 0.6;
  return {
    left: Math.max(0, region.left - padX), top: Math.max(0, region.top - padY),
    right: Math.min(imgW, region.right + padX), bottom: Math.min(imgH, region.bottom + padY),
  };
}

export interface TextLineLike { text: string; frame: Box }

/** The recognised lines whose centre is inside the box, top to bottom (then left to right). */
export function textInBox(lines: TextLineLike[], box: Box): string {
  const inside = lines.filter((l) => {
    const cx = (l.frame.left + l.frame.right) / 2, cy = (l.frame.top + l.frame.bottom) / 2;
    return cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom;
  });
  inside.sort((a, b) => {
    const h = Math.min(a.frame.bottom - a.frame.top, b.frame.bottom - b.frame.top);
    return Math.abs(a.frame.top - b.frame.top) < h * 0.5 ? a.frame.left - b.frame.left : a.frame.top - b.frame.top;
  });
  return inside.map((l) => l.text).join('\n');
}
