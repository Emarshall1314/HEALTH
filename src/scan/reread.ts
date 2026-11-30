// A second, closer read of the box you confirmed. The whole-photo read sees small print at a fraction of its
// real size; reading just the box from the full-size photo (enlarged when the print is small) often reads
// coloured, condensed or tiny text that the first pass got wrong. Both readings are kept and the better one used.
// Pure: sizes and text in, numbers and text out.
import type { Box } from './findRegion';
import { listItems } from './mergeText';

/** Line height the text recogniser reads best at, in pixels. */
const TARGET_LINE_PX = 44;
const MAX_SCALE = 3;
/** Keep the enlarged crop a size the phone handles quickly. */
const MAX_SIDE = 4000;

export interface CropPlan { originX: number; originY: number; width: number; height: number; scale: number }

/** The crop of the box (inside the photo), and how much to enlarge it so the median line is about TARGET_LINE_PX tall. */
export function rereadPlan(box: Box, imgW: number, imgH: number, lineHeights: number[]): CropPlan | null {
  const originX = Math.max(0, Math.round(box.left));
  const originY = Math.max(0, Math.round(box.top));
  const width = Math.min(Math.round(box.right), imgW) - originX;
  const height = Math.min(Math.round(box.bottom), imgH) - originY;
  if (width < 20 || height < 20) return null;
  const hs = lineHeights.filter((h) => h > 0).sort((a, b) => a - b);
  const median = hs.length ? hs[Math.floor(hs.length / 2)] : TARGET_LINE_PX;
  let scale = Math.min(MAX_SCALE, Math.max(1, TARGET_LINE_PX / median));
  scale = Math.min(scale, MAX_SIDE / Math.max(width, height));
  return { originX, originY, width, height, scale: Math.max(1, Math.round(scale * 100) / 100) };
}

/** How good a reading of an ingredient list looks: recognised ingredients count most, junk pieces against. */
export function labelReadingScore(text: string, isKnown: (name: string) => boolean): number {
  const items = listItems(text);
  let known = 0;
  let junk = 0;
  for (const it of items) {
    if (isKnown(it)) known++;
    else if (!/[a-zà-ÿ]{3}/i.test(it)) junk++;
  }
  return known * 10 - junk * 2 + Math.min(items.length, 60) * 0.1;
}

/** How good a reading of a nutrition table looks: numbers next to a nutrient word. */
export function nutritionReadingScore(text: string): number {
  return (text.match(/(?:energ|calor|fat|lipid|gras|carb|glucid|sugar|sucre|fib|protein|salt|sel|sodium)[^\n\d]{0,30}\d/gi) ?? []).length;
}

/** The better of several readings (the first wins ties). Empty readings never win. */
export function pickReading(readings: string[], score: (t: string) => number): { text: string; index: number } {
  let best = -1;
  let bestScore = -Infinity;
  readings.forEach((t, i) => {
    if (!t.trim()) return;
    const s = score(t);
    if (s > bestScore) { best = i; bestScore = s; }
  });
  return best < 0 ? { text: '', index: -1 } : { text: readings[best], index: best };
}

/**
 * A reading poor enough to try a backup reader: an ingredient list where under 70% of the pieces are recognised (or
 * fewer than 3), or a nutrition table with fewer than 4 values.
 */
export function looksWeak(text: string, purpose: 'label' | 'nutrition', isKnown: (name: string) => boolean): boolean {
  if (purpose === 'nutrition') return nutritionReadingScore(text) < 4;
  const items = listItems(text).filter((x) => /[a-zà-ÿ]{2}/i.test(x));
  const known = items.filter((x) => isKnown(x)).length;
  return known < 3 || known < 0.7 * items.length;
}
