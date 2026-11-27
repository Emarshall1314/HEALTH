// Make a signed database update between two seed.db builds.
//   npm run update:make -- --from path/to/old-seed.db [--to tools/out/seed.db]
// Writes tools/out/updates/<from>__<to>.json and updates tools/out/updates/latest.json.
// Attach both files to a GitHub Release (mark it "latest"); the app checks once a day.
import { createPrivateKey, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { makeDiff, type DiffDb } from '../src/data/seedDiff';
import type { Manifest } from '../src/data/updates';

const arg = (n: string, d?: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const from = arg('from');
const to = arg('to', join(__dirname, 'out', 'seed.db'))!;
if (!from) { console.error('usage: make-update --from old-seed.db [--to new-seed.db]'); process.exit(1); }
const keyPath = join(__dirname, 'keys', 'update-signing.pem');
if (!existsSync(keyPath)) { console.error('No signing key. Run npm run update:keygen first.'); process.exit(1); }

const nodeDb = (path: string): DiffDb => {
  const db = new DatabaseSync(path, { readOnly: true });
  return {
    all: (sql, ...p) => db.prepare(sql).all(...(p as never[])) as Record<string, unknown>[],
    get: (sql, ...p) => db.prepare(sql).get(...(p as never[])) as Record<string, unknown> | undefined,
    run: () => { throw new Error('read-only'); },
  };
};

const rubric = JSON.parse(readFileSync(join(__dirname, '..', 'rubric.json'), 'utf8'));
const diff = makeDiff(nodeDb(from), nodeDb(to), { rubric });
const payload = JSON.stringify(diff);
const signature = sign(null, Buffer.from(payload), createPrivateKey(readFileSync(keyPath))).toString('base64');

const outDir = join(__dirname, 'out', 'updates');
mkdirSync(outDir, { recursive: true });
const name = `${diff.from_seed_version}__${diff.to_seed_version}.json`;
writeFileSync(join(outDir, name), JSON.stringify({ payload, signature }));

const manifestPath = join(outDir, 'latest.json');
const manifest: Manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { seed_version: '', diffs: [] };
const base = 'https://github.com/Emarshall1314/health/releases/latest/download';
manifest.diffs = [...manifest.diffs.filter((d) => d.from !== diff.from_seed_version), { from: diff.from_seed_version, to: diff.to_seed_version, url: `${base}/${name}` }];
manifest.seed_version = diff.to_seed_version;
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log(`${name}: ${diff.ingredients.upsert.length} ingredients changed, ${diff.ingredients.delete.length} removed, flags for ${diff.flags.replace_for.length}, ${diff.rubric ? 'rules changed' : 'same rules'}${diff.hazard_refs ? ', hazard index replaced' : ''}`);
console.log(`Attach ${name} and latest.json to a GitHub Release marked "latest".`);
