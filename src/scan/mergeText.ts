// Joining two photos of the same ingredient list (a rounded bottle: one photo of each side). Each reading loses
// different words at its edges, so the lists are lined up item by item and the complete version of each kept.
// Pure: text in, text out. The review screen shows the result to check.
import { editDistance } from '../engine/correct';
import { trigramSimilarity } from '../engine/match';
import { linesToCommas } from '../engine/parse';

/** A cut-off or full "Ingredients" header (with anything before it), when a list follows. */
const HEADER = /^[\s\S]*?\b(?:ingr[eé]d[a-zéë]{0,9}|inci|zutaten|ingredientes|composition|sk[lł]adniki|slo[zž]en[ií]|zlo[zž]enie|sastojci|sestavine|[öo]sszetev[őo]k|ainesosat|συστατικά|состав|съставки)\b\s*[:.]?\s*(?=[^.]{0,80},)/i;

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** The ingredient pieces of one reading, in order, as written. */
export function listItems(text: string): string[] {
  let t = linesToCommas(text.replace(/\r/g, ''));
  t = t.replace(/-\n\s*/g, '').replace(/\s*\n\s*/g, ' ');
  t = t.replace(HEADER, '');
  // Commas, semicolons, and full stops that were really commas ("Citrate. Betaine") separate items.
  return t.split(/\s*[,;]\s*|(?<=[a-z]{3})\.\s+(?=[a-z])/i).map((x) => x.trim().replace(/\.$/, '').trim()).filter((x) => norm(x).length > 0);
}

/** The same ingredient read twice, even when one reading lost letters at the edge of the photo. */
export function sameItem(a: string, b: string): boolean {
  const x = norm(a);
  const y = norm(b);
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= 3 && long.includes(short)) return true; // clipped at either end: "cerin" in "glycerin"
  if (short.length >= 4) {
    // clipped plus one misread letter: "bcerin" ends like "glycerin"
    const tail = long.slice(long.length - short.length);
    const head = long.slice(0, short.length);
    if (editDistance(short, tail, 1) <= 1 || editDistance(short, head, 1) <= 1) return true;
  }
  // Same first word, and the next word agrees as far as it goes: "rosa ca" / "rosa canina fruit oil",
  // "mangifera ndica seed" / "mangifera indica seed butter", "ger" / "geraniol".
  const wx = x.split(' ');
  const wy = y.split(' ');
  const close = (p: string, q: string) => p === q || (Math.min(p.length, q.length) >= 2 && (p.startsWith(q) || q.startsWith(p))) || (Math.min(p.length, q.length) >= 4 && editDistance(p, q, 1) <= 1);
  if (wx.length === 1 || wy.length === 1) {
    const [one, many] = wx.length === 1 ? [wx[0], wy] : [wy[0], wx];
    if (one.length >= 3 && many[0].startsWith(one) && many.length <= 2) return true;
  } else if (close(wx[0], wy[0]) && wx[0].length >= 3 && close(wx[1], wy[1])) {
    return true;
  }
  return trigramSimilarity(x, y) >= 0.55;
}

/** One word read twice: equal, same start, same end within a slip, or two slips in a long word. */
function wordClose(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 3 && b.length >= 3 && a.slice(0, 3) === b.slice(0, 3)) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length >= 4 && editDistance(s, l.slice(l.length - s.length), 1) <= 1) return true;
  return s.length >= 6 && editDistance(a, b, 2) <= 2;
}

/** How complete a reading looks: longer is better; fragments ("&", ":", one- or two-letter bits) and run-ons count against it. */
function quality(s: string): number {
  const words = norm(s).split(' ');
  const junk = (s.match(/[&:.]/g)?.length ?? 0) + words.filter((w) => w.length <= 2).length;
  // Ingredient names rarely run past five words: a longer reading is usually several fused at a clipped line end.
  return norm(s).length - 8 * junk - 12 * Math.max(0, words.length - 5);
}

/** The better of two readings of one ingredient: the one the database knows, else the more complete one. */
function better(a: string, b: string, isKnown?: (name: string) => boolean): string {
  if (isKnown) {
    const ka = isKnown(a);
    const kb = isKnown(b);
    if (ka !== kb) return ka ? a : b;
  }
  return quality(b) > quality(a) ? b : a;
}

export interface Merged { text: string; items: string[]; added: number; improved: number }

/**
 * Line the two lists up (longest common sequence of matching items), keep the better reading of each matched pair,
 * and put items only one photo caught in their place. `isKnown` (a database lookup) breaks ties toward real names.
 */
export function mergeReadings(first: string, second: string, isKnown?: (name: string) => boolean): Merged {
  const A = listItems(first);
  const B = listItems(second);
  if (!A.length) return { text: second.trim(), items: B, added: B.length, improved: 0 };
  if (!B.length) return { text: first.trim(), items: A, added: 0, improved: 0 };
  const n = A.length;
  const m = B.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      L[i][j] = sameItem(A[i], B[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    }
  }
  const out: { text: string; paired: boolean; fromB: boolean }[] = [];
  let improved = 0;
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (sameItem(A[i], B[j]) && L[i][j] === L[i + 1][j + 1] + 1) {
      const pick = better(A[i], B[j], isKnown);
      if (pick !== A[i]) improved++;
      out.push({ text: pick, paired: true, fromB: false });
      i++;
      j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) {
      out.push({ text: A[i++], paired: false, fromB: false });
    } else {
      out.push({ text: B[j++], paired: false, fromB: true });
    }
  }
  while (i < n) out.push({ text: A[i++], paired: false, fromB: false });
  while (j < m) out.push({ text: B[j++], paired: false, fromB: true });
  // An unpaired piece whose words all appear in the items next to it is two of them fused where a line was clipped
  // ("sodium hyaur lathan gum" beside "sodium hyaluronate" and "xanthan gum"): drop it, unless the database knows it.
  const kept = out.filter((x, k) => {
    if (x.paired || isKnown?.(x.text)) return true;
    const near = [...out.slice(Math.max(0, k - 2), k), ...out.slice(k + 1, k + 3)].filter((y) => y.fromB !== x.fromB || y.paired);
    const words = norm(x.text).split(' ').filter((w) => w.length > 2);
    // Each word must be found next door, and it takes two different neighbours to cover it (one half each).
    const coveredBy = words.map((w) => near.findIndex((y) => norm(y.text).split(' ').some((v) => wordClose(w, v))));
    const fused = words.length >= 2 && coveredBy.every((c) => c >= 0) && new Set(coveredBy).size >= 2;
    return !fused;
  });
  const items = kept.map((x) => x.text);
  return { text: `Ingredients: ${items.join(', ')}.`, items, added: kept.filter((x) => x.fromB && !x.paired).length, improved };
}
