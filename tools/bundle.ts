// Copy tools/out/seed.db into the app and record its version, so an installed app can tell
// that a newer database came with an app update and merge it (src/data/bundledSeed.ts).
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = join(__dirname, '..');
const src = join(__dirname, 'out', 'seed.db');
const db = new DatabaseSync(src, { readOnly: true });
const version = (db.prepare("SELECT value FROM meta WHERE key = 'seed_version'").get() as { value: string }).value;
db.close();
copyFileSync(src, join(root, 'assets', 'seed.db'));
writeFileSync(join(root, 'src', 'data', 'bundledSeedVersion.ts'), `// Written by tools/bundle.ts. Do not edit.\nexport const BUNDLED_SEED_VERSION = '${version}';\n`);
console.log(`bundled assets/seed.db (${version})`);
