// Database updates: signed diff files you host yourself (GitHub Releases), checked at most once a day.
// Rule changes ride along in the diff and re-score everything, history included.
import nacl from 'tweetnacl';

import { getSetting, setSetting } from './db';
import { storeRubric } from './rubricStore';
import { applyDiff, type ApplyReport, type DiffDb, type SeedDiff } from './seedDiff';

export interface Manifest { seed_version: string; diffs: { from: string; to: string; url: string }[] }
export interface Envelope { payload: string; signature: string }

export type UpdateResult =
  | { status: 'not-configured' }
  | { status: 'checked-recently' }
  | { status: 'up-to-date'; version: string }
  | { status: 'updated'; from: string; to: string; reports: ApplyReport[] }
  | { status: 'no-path'; from: string; latest: string }
  | { status: 'error'; message: string };

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0, acc = 0, j = 0;
  for (const ch of clean) {
    acc = (acc << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) { bits -= 8; out[j++] = (acc >> bits) & 0xff; }
  }
  return out.slice(0, j);
}

/** The payload, if and only if it was signed with the matching private key. */
export function verifyEnvelope(env: Envelope, publicKeyB64: string): SeedDiff {
  const ok = nacl.sign.detached.verify(new TextEncoder().encode(env.payload), fromBase64(env.signature), fromBase64(publicKeyB64));
  if (!ok) throw new Error('Update signature is not valid; ignoring it');
  return JSON.parse(env.payload) as SeedDiff;
}

const meta = (db: DiffDb, key: string) => (db.get('SELECT value FROM meta WHERE key = ?', key)?.value as string | undefined) ?? '';

export async function checkForUpdates(
  db: DiffDb,
  opts: { publicKey: string; manifestUrl: string; fetchImpl?: typeof fetch; now?: Date; force?: boolean; settings: { get(k: string): string | null; set(k: string, v: string): void } },
): Promise<UpdateResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? new Date();
  if (!opts.publicKey) return { status: 'not-configured' };
  const last = opts.settings.get('update_checked_at');
  if (!opts.force && last && now.getTime() - Date.parse(last) < 86400000) return { status: 'checked-recently' };
  try {
    const res = await fetchImpl(opts.manifestUrl);
    if (!res.ok) throw new Error(`Update check failed (HTTP ${res.status})`);
    const manifest = (await res.json()) as Manifest;
    opts.settings.set('update_checked_at', now.toISOString());
    const from = meta(db, 'seed_version');
    if (manifest.seed_version === from) return { status: 'up-to-date', version: from };
    // Follow the chain of diffs from the version we have to the latest.
    const chain: Manifest['diffs'] = [];
    for (let v = from; v !== manifest.seed_version;) {
      const step = manifest.diffs.find((d) => d.from === v);
      if (!step || chain.length > 50) return { status: 'no-path', from, latest: manifest.seed_version };
      chain.push(step);
      v = step.to;
    }
    const reports: ApplyReport[] = [];
    for (const step of chain) {
      const r = await fetchImpl(step.url);
      if (!r.ok) throw new Error(`Download failed (HTTP ${r.status})`);
      const diff = verifyEnvelope((await r.json()) as Envelope, opts.publicKey);
      if (diff.from_seed_version !== meta(db, 'seed_version')) throw new Error('Update does not fit this database version');
      db.run('BEGIN');
      try {
        reports.push(applyDiff(db, diff, (rubric) => storeRubric({ runSync: (sql: string, ...p: unknown[]) => db.run(sql, ...p) } as never, rubric)));
        db.run('COMMIT');
      } catch (e) {
        db.run('ROLLBACK');
        throw e;
      }
    }
    return { status: 'updated', from, to: manifest.seed_version, reports };
  } catch (e) {
    return { status: 'error', message: (e as Error).message };
  }
}

export const settingsOf = (db: Parameters<typeof getSetting>[0] & Parameters<typeof setSetting>[0]) => ({
  get: (k: string) => getSetting(db, k),
  set: (k: string, v: string) => setSetting(db, k, v),
});
