// Hold-to-burst on a rounded bottle: several stills taken while the bottle turns. Each is read on the phone,
// the ingredient list found in it (no crop step), and the readings joined in order. Pure: OCR results in, text out.
import { findRegion, linesOf, textInBox, type Box } from './findRegion';
import { mergeReadings } from './mergeText';

export interface BurstReading {
  blocks: { text: string; frame: Box; lines: { text: string; frame: Box }[] }[];
  width: number;
  height: number;
}

export interface BurstResult { text: string; used: number; skipped: number; added: number; improved: number }

/** The list part of one photo: the text inside the region found around it, else everything read. */
export function listTextOf(r: BurstReading): string {
  const region = findRegion(r.blocks, r.width, r.height, 'label');
  const lines = linesOf(r.blocks);
  return region ? textInBox(lines, region, r.width, r.height) : r.blocks.map((b) => b.text).join('\n');
}

/** Shows part of an ingredient list: at least two commas (a photo of the back of the bottle has none). */
const showsList = (t: string) => (t.match(/,/g)?.length ?? 0) >= 2;

/** Join the photos in the order taken, onto `start` (the text so far, when adding to an earlier photo). */
export function joinBurst(readings: BurstReading[], isKnown?: (name: string) => boolean, start = ''): BurstResult {
  let text = start.trim();
  let used = 0;
  let added = 0;
  let improved = 0;
  for (const r of readings) {
    const t = listTextOf(r);
    if (!showsList(t)) continue;
    if (!text) {
      text = t;
    } else {
      const m = mergeReadings(text, t, isKnown);
      text = m.text;
      added += m.added;
      improved += m.improved;
    }
    used++;
  }
  return { text, used, skipped: readings.length - used, added, improved };
}
