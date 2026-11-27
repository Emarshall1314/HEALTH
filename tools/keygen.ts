// One-time: create the Ed25519 key pair that signs database updates.
//   npm run update:keygen
// The private key goes to tools/keys/update-signing.pem (never committed). Keep a backup: without it
// you can't publish updates the installed app will accept. The public key is written into the app.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(__dirname, 'keys');
const priv = join(dir, 'update-signing.pem');
if (existsSync(priv) && !process.argv.includes('--force')) {
  console.error(`${priv} already exists. Re-run with --force to replace it (installed apps will then reject updates until rebuilt).`);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
writeFileSync(priv, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
const x = (publicKey.export({ format: 'jwk' }) as { x: string }).x;
const b64 = Buffer.from(x, 'base64url').toString('base64');
const keyFile = join(__dirname, '..', 'src', 'data', 'updateKey.ts');
writeFileSync(keyFile, readFileSync(keyFile, 'utf8').replace(/export const UPDATE_PUBLIC_KEY = '[^']*';/, `export const UPDATE_PUBLIC_KEY = '${b64}';`));
console.log(`Private key: ${priv}  (back it up somewhere safe; it is gitignored)\nPublic key written to src/data/updateKey.ts. Rebuild the app so it trusts this key.`);
