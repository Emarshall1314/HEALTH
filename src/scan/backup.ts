// Backup label readers, for when the phone's own reading is poor: Google Cloud Vision (your API key) and the AI you
// set up (if it's allowed to read labels). Each reads the photo of the box you confirmed; the caller keeps whichever
// reading recognises the most (src/scan/reread.ts). Nothing is sent anywhere unless you've set one up.
import type { SQLiteDatabase } from 'expo-sqlite';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as SecureStore from 'expo-secure-store';

import { getSetting, setSetting } from '../data/db';
import { activeLlmConfig } from '../lookup/llm/settings';
import { transcribeImage, type ReadPurpose } from '../lookup/llm/transcribe';
import { linesOf, textInBox } from './findRegion';
import { googleVisionRead } from './vision';

export type ReadBy = 'phone' | 'google' | 'ai';
const VISION_KEY = 'google_vision_api_key';

export async function saveVisionKey(key: string | null): Promise<void> {
  if (key?.trim()) await SecureStore.setItemAsync(VISION_KEY, key.trim());
  else await SecureStore.deleteItemAsync(VISION_KEY);
}
export const hasVisionKey = async () => !!(await SecureStore.getItemAsync(VISION_KEY));

/** Whether the AI may read label photos (on unless switched off; needs the AI set up too). */
export const aiReadsLabels = (db: SQLiteDatabase) => getSetting(db, 'ai_reads_labels') !== '0';
export const setAiReadsLabels = (db: SQLiteDatabase, on: boolean) => setSetting(db, 'ai_reads_labels', on ? '1' : '0');

/** Which backup readers are set up. */
export async function backupReaders(db: SQLiteDatabase): Promise<{ google: string | null; ai: Awaited<ReturnType<typeof activeLlmConfig>> }> {
  const google = await SecureStore.getItemAsync(VISION_KEY).catch(() => null);
  const ai = aiReadsLabels(db) ? await activeLlmConfig(db).catch(() => null) : null;
  return { google: google || null, ai };
}

/** The photo as base64 JPEG, no longer than `maxSide` (Vision reads up to ~4000 px; AI models scale big photos down). */
async function asJpeg(uri: string, maxSide: number): Promise<string> {
  const ref = await ImageManipulator.manipulate(uri).renderAsync();
  let ctx = ImageManipulator.manipulate(uri);
  const long = Math.max(ref.width, ref.height);
  if (long > maxSide) ctx = ref.width >= ref.height ? ctx.resize({ width: maxSide }) : ctx.resize({ height: maxSide });
  const saved = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
  if (!saved.base64) throw new Error('Could not read the photo');
  return saved.base64;
}

export interface BackupReading { text: string; by: Exclude<ReadBy, 'phone'>; error?: string }

/** Read the photo with every backup reader that's set up (or just `only`). Failures come back with `error`. */
export async function readWithBackups(db: SQLiteDatabase, uri: string, purpose: ReadPurpose, only?: 'google' | 'ai'): Promise<BackupReading[]> {
  const { google, ai } = await backupReaders(db);
  const jobs: Promise<BackupReading>[] = [];
  if (google && only !== 'ai') {
    jobs.push(asJpeg(uri, 3000).then(async (b64) => {
      const r = await googleVisionRead(b64, google);
      return { text: r ? textInBox(linesOf(r.blocks), { left: 0, top: 0, right: r.width, bottom: r.height }, r.width, r.height, purpose) : '', by: 'google' as const };
    }).catch((e: Error) => ({ text: '', by: 'google' as const, error: e.message })));
  }
  if (ai && only !== 'google') {
    jobs.push(asJpeg(uri, 1600).then(async (b64) => ({ text: await transcribeImage(ai, b64, purpose), by: 'ai' as const }))
      .catch((e: Error) => ({ text: '', by: 'ai' as const, error: e.message })));
  }
  return Promise.all(jobs);
}
