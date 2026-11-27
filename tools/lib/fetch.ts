// Cached downloads for the seed pipeline. Everything lands in tools/cache/ so re-runs are offline.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const CACHE_DIR = join(__dirname, '..', 'cache');
mkdirSync(CACHE_DIR, { recursive: true });

// Open Food Facts asks for a descriptive User-Agent. No personal contact details here.
export const USER_AGENT = 'HealthinessScanner-seed/0.2 (personal, non-commercial)';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function cachePath(key: string, ext: string): string {
  const safe = key.replace(/[^a-z0-9]+/gi, '_').slice(0, 80);
  const h = createHash('sha1').update(key).digest('hex').slice(0, 8);
  return join(CACHE_DIR, `${safe}_${h}.${ext}`);
}

export interface FetchOpts { ext?: string; retries?: number; refresh?: boolean; minDelayMs?: number }

let lastRequest = 0;

/** GET with cache, retries and a polite delay between live requests. */
export async function fetchCached(url: string, opts: FetchOpts = {}): Promise<Buffer> {
  const file = cachePath(url, opts.ext ?? 'bin');
  if (!opts.refresh && existsSync(file)) return readFileSync(file);
  if (!opts.refresh && existsSync(`${file}.404`)) throw new Error(`HTTP 404 for ${url} (cached)`);
  const retries = opts.retries ?? 4;
  for (let attempt = 0; ; attempt++) {
    const wait = (opts.minDelayMs ?? 300) - (Date.now() - lastRequest);
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
      if (res.status === 404) {
        writeFileSync(`${file}.404`, '');
        throw Object.assign(new Error(`HTTP 404 for ${url}`), { permanent: true });
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const ct = res.headers.get('content-type') ?? '';
      const buf = Buffer.from(await res.arrayBuffer());
      if (opts.ext === 'json' && ct.includes('text/html')) throw new Error(`HTML instead of JSON for ${url}`);
      writeFileSync(file, buf);
      return buf;
    } catch (e) {
      if (attempt >= retries || (e as { permanent?: boolean }).permanent) throw e;
      const backoff = 2000 * 2 ** attempt;
      console.warn(`  retry ${attempt + 1}/${retries} in ${backoff / 1000}s: ${(e as Error).message}`);
      await sleep(backoff);
    }
  }
}

export async function fetchText(url: string, opts: FetchOpts = {}): Promise<string> {
  return (await fetchCached(url, { ext: 'txt', ...opts })).toString('utf8');
}

export async function fetchJson<T = unknown>(url: string, opts: FetchOpts = {}): Promise<T> {
  return JSON.parse((await fetchCached(url, { ext: 'json', ...opts })).toString('utf8')) as T;
}
