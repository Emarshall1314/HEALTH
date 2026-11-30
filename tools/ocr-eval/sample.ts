// Pick labelled products from the Open Food Facts data export (streamed, nothing saved but the sample): each has a
// shopper's photo chosen as its ingredients photo and the list typed in the same language.
//   npx tsx tools/ocr-eval/sample.ts [--count 6000] [--source off|obf] [--out tools/out/ocr-candidates.jsonl]
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

import { USER_AGENT } from '../lib/fetch';

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
// --source obf: Open Beauty Facts (cosmetics: INCI lists on tubes and bottles).
const src = opt('source') === 'obf' ? 'obf' : 'off';
const EXPORT = src === 'obf' ? 'https://static.openbeautyfacts.org/data/openbeautyfacts-products.jsonl.gz' : 'https://static.openfoodfacts.org/data/openfoodfacts-products.jsonl.gz';
const want = Number(opt('count') ?? 6000);
const outPath = opt('out') ?? join(__dirname, '..', 'out', 'ocr-candidates.jsonl');

type Img = { imgid?: string | number; sizes?: { full?: { w: number; h: number } } };

(async () => {
  const res = await fetch(EXPORT, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${EXPORT}`);
  const body = Readable.fromWeb(res.body as never).pipe(createGunzip());
  const out = createWriteStream(outPath);
  let seen = 0;
  let kept = 0;
  for await (const line of createInterface({ input: body, crlfDelay: Infinity })) {
    seen++;
    let p: Record<string, unknown>;
    try { p = JSON.parse(line); } catch { continue; }
    const imgs = (p.images ?? {}) as Record<string, Img>;
    for (const [key, sel] of Object.entries(imgs)) {
      if (!key.startsWith('ingredients_') || !sel?.imgid) continue;
      const lc = key.slice('ingredients_'.length);
      const text = p[`ingredients_text_${lc}`];
      if (typeof text !== 'string' || text.length < 25) continue;
      const full = imgs[String(sel.imgid)]?.sizes?.full;
      out.write(`${JSON.stringify({ code: p.code, lc, imgid: String(sel.imgid), w: full?.w, h: full?.h, text, ...(src === 'obf' && { src }) })}\n`);
      kept++;
      break;
    }
    if (kept >= want) break;
  }
  out.end();
  console.log(`${kept} labelled products from the first ${seen} in the export -> ${outPath}`);
  body.destroy();
  process.exit(0);
})();
