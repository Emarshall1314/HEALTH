// Phase 6 done-when: database updates apply without touching your data; changing the rubric re-scores history.
import { generateKeyPairSync, sign } from 'node:crypto';

import { defaultRubric } from '../../engine/rubric';
import { analyse } from '../../pipeline';
import { seedCopy } from '../../test-utils/fakeExpoDb';
import { getSetting, ingredientStore, listScans, migrate, recordScan, setSetting } from '../db';
import { expoDiffDb } from '../expoDiffDb';
import { activeRubric, storeRubric } from '../rubricStore';
import { applyDiff, makeDiff } from '../seedDiff';
import { checkForUpdates, verifyEnvelope } from '../updates';

const BHA_CREAM = 'Water (Aqua), Glycerin, Cetearyl Alcohol, Fragrance (Parfum), Phenoxyethanol, BHA';

async function setup() {
  const oldSeed = seedCopy(), newSeed = seedCopy(), user = seedCopy();
  for (const d of [oldSeed, newSeed, user]) await migrate(d);
  for (const d of [oldSeed, user]) d.runSync("UPDATE meta SET value = 'v1' WHERE key = 'seed_version'");
  // The new build: one summary changed, a new flag, one entry gone, a synonym gone, new rules version.
  newSeed.runSync("UPDATE meta SET value = 'v2' WHERE key = 'seed_version'");
  newSeed.runSync("UPDATE meta SET value = '9.0.0' WHERE key = 'rubric_version'");
  newSeed.runSync("UPDATE ingredients SET summary = 'Updated summary.' WHERE id = 'e330'");
  newSeed.runSync("UPDATE ingredients SET summary = 'Seed says something new.' WHERE id = 'e320'");
  newSeed.runSync("INSERT INTO flags (ingredient_id, authority, classification, route, detail, as_of, source_url) VALUES ('e330', 'EU ED list', 'under assessment', 'any', 'test', '2027-01-01', 'https://edlists.org/x')");
  for (const t of ['synonyms', 'synonyms_fts', 'flags', 'market_status']) newSeed.runSync(`DELETE FROM ${t} WHERE ingredient_id = 'e999'`);
  newSeed.runSync("DELETE FROM ingredients WHERE id = 'e999'");
  newSeed.runSync("DELETE FROM synonyms WHERE text_normalized = 'citric acid' AND ingredient_id = 'e330'");
  // Your data on the phone.
  user.runSync("UPDATE ingredients SET status = 'curated', summary = 'My reviewed note.' WHERE id = 'e320'");
  user.runSync("INSERT INTO ingredients (id, canonical_name, category, domains, evidence_level, history_of_use, status, origin) VALUES ('u-test', 'Test', 'x', 'food', 'limited', 'novel', 'provisional', 'LLM')");
  user.runSync("INSERT INTO flags (ingredient_id, authority, classification, route, detail, as_of, source_url) VALUES ('e330', 'IARC', 'Group 3', 'any', 'AI-assessed (anthropic), cited source', '2026-12-01', 'https://who.int/x')");
  user.runSync("INSERT INTO synonyms (text_normalized, ingredient_id, type) VALUES ('my odd label word', 'e330', 'learned')");
  recordScan(user, { method: 'typed', ingredientsRaw: BHA_CREAM, useType: 'leave-on', name: 'My cream' });
  return { oldSeed, newSeed, user };
}

const newRubric = { ...defaultRubric, version: '9.0.0', severity_caps: { ...defaultRubric.severity_caps, moderate: 55 } };

describe('database updates', () => {
  it('applies seed changes and leaves your data alone', async () => {
    const { oldSeed, newSeed, user } = await setup();
    expect(user.getFirstSync("SELECT 1 AS x FROM ingredients WHERE id = 'e999'")).toEqual({ x: 1 });
    const diff = makeDiff(expoDiffDb(oldSeed), expoDiffDb(newSeed), { rubric: newRubric });
    expect(diff).toMatchObject({ from_seed_version: 'v1', to_seed_version: 'v2', rubric_version: '9.0.0' });
    expect(diff.ingredients.upsert.map((r) => r.id).sort()).toEqual(['e320', 'e330']);
    expect(diff.ingredients.delete).toEqual(['e999']);

    const rep = applyDiff(expoDiffDb(user), diff, (r) => storeRubric(user, r));
    expect(rep).toMatchObject({ ingredients: 1, skippedCurated: 1, deleted: 1, rubric: true });

    const get = (sql: string) => user.getFirstSync(sql);
    expect(get("SELECT summary FROM ingredients WHERE id = 'e330'")).toEqual({ summary: 'Updated summary.' });
    expect(get("SELECT summary, status FROM ingredients WHERE id = 'e320'")).toEqual({ summary: 'My reviewed note.', status: 'curated' });
    expect(get("SELECT status FROM ingredients WHERE id = 'e999'")).toEqual({ status: 'rejected' });
    expect(get("SELECT count(*) AS n FROM flags WHERE ingredient_id = 'e330' AND authority = 'EU ED list'")).toEqual({ n: 1 });
    expect(get("SELECT count(*) AS n FROM flags WHERE detail LIKE 'AI-assessed%'")).toEqual({ n: 1 });
    expect(get("SELECT 1 AS x FROM ingredients WHERE id = 'u-test'")).toEqual({ x: 1 });
    expect(get("SELECT 1 AS x FROM synonyms WHERE text_normalized = 'my odd label word'")).toEqual({ x: 1 });
    expect(get("SELECT 1 AS x FROM synonyms WHERE text_normalized = 'citric acid' AND ingredient_id = 'e330'")).toBeNull();
    expect(get("SELECT value FROM meta WHERE key = 'seed_version'")).toEqual({ value: 'v2' });
    expect(listScans(user)).toHaveLength(1);
  });

  it('changing the rubric re-scores history', async () => {
    const { user } = await setup();
    const scoreHistory = () => listScans(user).map((s) => analyse({ ingredientsText: s.ingredientsRaw, useType: s.useType, homeMarket: 'CA' }, ingredientStore(user), activeRubric(user)).ingredients.score);
    expect(scoreHistory()).toEqual([59]);
    storeRubric(user, newRubric);
    expect(activeRubric(user).version).toBe('9.0.0');
    expect(scoreHistory()).toEqual([55]);
  });

  it('an older rubric from an update never replaces newer bundled rules', async () => {
    const { user } = await setup();
    storeRubric(user, { ...defaultRubric, version: '0.1.0' });
    expect(activeRubric(user)).toBe(defaultRubric);
  });
});

describe('signed update files', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = Buffer.from((publicKey.export({ format: 'jwk' }) as { x: string }).x, 'base64url').toString('base64');
  const envelope = (payload: string) => ({ payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64') });

  it('accepts a correctly signed file and rejects a tampered one', () => {
    const env = envelope(JSON.stringify({ format: 1, hello: 'world' }));
    expect(verifyEnvelope(env, pub)).toEqual({ format: 1, hello: 'world' });
    expect(() => verifyEnvelope({ ...env, payload: env.payload.replace('world', 'evil') }, pub)).toThrow(/signature/);
  });

  it('checks the manifest, follows the chain, and applies; once a day', async () => {
    const { oldSeed, newSeed, user } = await setup();
    const diff = makeDiff(expoDiffDb(oldSeed), expoDiffDb(newSeed), { rubric: newRubric });
    const files: Record<string, unknown> = {
      'https://x/latest.json': { seed_version: 'v2', diffs: [{ from: 'v1', to: 'v2', url: 'https://x/v1__v2.json' }] },
      'https://x/v1__v2.json': envelope(JSON.stringify(diff)),
    };
    const fetchImpl = (async (u: string) => ({ ok: !!files[u], status: files[u] ? 200 : 404, json: async () => files[u] })) as unknown as typeof fetch;
    const settings = { get: (k: string) => getSetting(user, k), set: (k: string, v: string) => setSetting(user, k, v) };
    const opts = { publicKey: pub, manifestUrl: 'https://x/latest.json', fetchImpl, settings, now: new Date('2027-01-01T00:00:00Z') };

    expect(await checkForUpdates(expoDiffDb(user), { ...opts, publicKey: '' })).toEqual({ status: 'not-configured' });
    expect(await checkForUpdates(expoDiffDb(user), opts)).toMatchObject({ status: 'updated', from: 'v1', to: 'v2' });
    expect(activeRubric(user).version).toBe('9.0.0');
    expect(await checkForUpdates(expoDiffDb(user), opts)).toEqual({ status: 'checked-recently' });
    expect(await checkForUpdates(expoDiffDb(user), { ...opts, force: true })).toEqual({ status: 'up-to-date', version: 'v2' });
  });

  it('a bad signature changes nothing', async () => {
    const { oldSeed, newSeed, user } = await setup();
    const diff = makeDiff(expoDiffDb(oldSeed), expoDiffDb(newSeed));
    const bad = { ...envelope(JSON.stringify(diff)), signature: envelope('other').signature };
    const files: Record<string, unknown> = { 'm': { seed_version: 'v2', diffs: [{ from: 'v1', to: 'v2', url: 'd' }] }, 'd': bad };
    const fetchImpl = (async (u: string) => ({ ok: true, status: 200, json: async () => files[u] })) as unknown as typeof fetch;
    const r = await checkForUpdates(expoDiffDb(user), { publicKey: pub, manifestUrl: 'm', fetchImpl, settings: { get: () => null, set: () => {} } });
    expect(r).toEqual({ status: 'error', message: 'Update signature is not valid; ignoring it' });
    expect(user.getFirstSync("SELECT value FROM meta WHERE key = 'seed_version'")).toEqual({ value: 'v1' });
  });
});

describe('a big bundled update', () => {
  it('adds tens of thousands of names in seconds, and the name search sees them (it used to take tens of minutes on a phone)', () => {
    // An older install: drop 60,000 names, as the database before this update had.
    const user = seedCopy(), bundled = seedCopy();
    user.runSync("DELETE FROM synonyms WHERE rowid IN (SELECT rowid FROM synonyms WHERE type != 'learned' ORDER BY rowid DESC LIMIT 60000)");
    user.runSync('DELETE FROM synonyms_fts');
    user.runSync('INSERT INTO synonyms_fts (text_normalized, ingredient_id) SELECT text_normalized, ingredient_id FROM synonyms');
    user.runSync("UPDATE meta SET value = '2000' WHERE key = 'seed_version'");
    const t = Date.now();
    const diff = makeDiff(expoDiffDb(user), expoDiffDb(bundled));
    expect(diff.synonyms.upsert.length).toBeGreaterThanOrEqual(60000);
    const rep = applyDiff(expoDiffDb(user), diff);
    expect(Date.now() - t).toBeLessThan(15000);
    expect(rep.synonyms).toBe(diff.synonyms.upsert.length);
    const count = (db: typeof user, sql: string) => (db.getFirstSync(sql) as { n: number }).n;
    expect(count(user, 'SELECT count(*) n FROM synonyms')).toBe(count(bundled, 'SELECT count(*) n FROM synonyms'));
    expect(count(user, 'SELECT count(*) n FROM synonyms_fts')).toBe(count(user, 'SELECT count(*) n FROM synonyms'));
    const added = diff.synonyms.upsert[0];
    expect(user.getFirstSync('SELECT ingredient_id FROM synonyms_fts WHERE synonyms_fts MATCH ? AND ingredient_id = ?', `"${String(added.text_normalized).replace(/"/g, '""')}"`, String(added.ingredient_id))).toBeTruthy();
  });
});
