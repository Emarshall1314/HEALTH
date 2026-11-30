// Google Cloud Vision results (Open Food Facts keeps one for every photo) turned into the shape the phone's
// text reader gives: blocks of lines, each with its text and an upright box. Pure.
import type { BurstReading } from '../../src/scan/burst';
import type { Box } from '../../src/scan/findRegion';

type V = { x?: number; y?: number };
interface Sym { text: string; boundingBox?: { vertices: V[] }; property?: { detectedBreak?: { type: string } } }
interface Word { symbols: Sym[] }
interface Para { words: Word[] }
interface Block { paragraphs: Para[] }
export interface VisionResponse { responses?: { fullTextAnnotation?: { text: string; pages: { width: number; height: number; blocks: Block[] }[] } }[] }

const boxOf = (vs: V[]): Box => {
  const xs = vs.map((v) => v.x ?? 0);
  const ys = vs.map((v) => v.y ?? 0);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
};
const join = (a: Box | null, b: Box): Box => (a ? { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) } : b);

/** Blocks of lines as the phone reads them. Null when Vision found no text. */
export function fromVision(v: VisionResponse): BurstReading | null {
  const fta = v.responses?.[0]?.fullTextAnnotation;
  const page = fta?.pages?.[0];
  if (!page) return null;
  const blocks: BurstReading['blocks'] = [];
  for (const b of page.blocks) {
    const lines: { text: string; frame: Box }[] = [];
    let text = '';
    let frame: Box | null = null;
    const end = () => {
      if (text.trim() && frame) lines.push({ text: text.trim(), frame });
      text = '';
      frame = null;
    };
    for (const p of b.paragraphs) {
      for (const w of p.words) {
        for (const s of w.symbols) {
          text += s.text;
          if (s.boundingBox?.vertices?.length) frame = join(frame, boxOf(s.boundingBox.vertices));
          const br = s.property?.detectedBreak?.type;
          if (br === 'SPACE' || br === 'SURE_SPACE') text += ' ';
          else if (br === 'HYPHEN') { text += '-'; end(); } else if (br === 'EOL_SURE_SPACE' || br === 'LINE_BREAK') end();
        }
      }
      end();
    }
    if (!lines.length) continue;
    blocks.push({ text: lines.map((l) => l.text).join('\n'), frame: lines.map((l) => l.frame).reduce<Box | null>((a, f) => join(a, f), null)!, lines });
  }
  return { blocks, width: page.width, height: page.height };
}
