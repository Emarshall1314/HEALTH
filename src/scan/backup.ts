// The backup label reader, for when the phone's own reading is poor: the AI you set up (if it's allowed to read
// labels) reads the photo of the box you confirmed, and the caller keeps whichever reading recognises the most
// (src/scan/reread.ts). Nothing is sent anywhere unless the AI is set up and switched on.
import type { SQLiteDatabase } from 'expo-sqlite';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { getSetting, setSetting } from '../data/db';
import { activeLlmConfig } from '../lookup/llm/settings';
import type { LlmConfig } from '../lookup/llm/types';
import { transcribeImage, type ReadPurpose } from '../lookup/llm/transcribe';

export type ReadBy = 'phone' | 'ai';

/** Whether the AI may read label photos (on unless switched off; needs the AI set up too). */
export const aiReadsLabels = (db: SQLiteDatabase) => getSetting(db, 'ai_reads_labels') !== '0';
export const setAiReadsLabels = (db: SQLiteDatabase, on: boolean) => setSetting(db, 'ai_reads_labels', on ? '1' : '0');

/** The AI to read labels with, or null when it isn't set up or may not read labels. */
export async function backupReader(db: SQLiteDatabase): Promise<LlmConfig | null> {
  return aiReadsLabels(db) ? activeLlmConfig(db).catch(() => null) : null;
}

/** The photo as base64 JPEG, no longer than `maxSide` (AI models scale big photos down anyway). */
async function asJpeg(uri: string, maxSide: number): Promise<string> {
  const ref = await ImageManipulator.manipulate(uri).renderAsync();
  let ctx = ImageManipulator.manipulate(uri);
  const long = Math.max(ref.width, ref.height);
  if (long > maxSide) ctx = ref.width >= ref.height ? ctx.resize({ width: maxSide }) : ctx.resize({ height: maxSide });
  const saved = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
  if (!saved.base64) throw new Error('Could not read the photo');
  return saved.base64;
}

export interface BackupReading { text: string; error?: string }

/** The AI's reading of the photo ('' with `error` when it failed, or when no AI is set up). */
export async function readWithBackup(db: SQLiteDatabase, uri: string, purpose: ReadPurpose): Promise<BackupReading> {
  const ai = await backupReader(db);
  if (!ai) return { text: '', error: 'No AI set up' };
  return asJpeg(uri, 1600).then(async (b64) => ({ text: await transcribeImage(ai, b64, purpose) }))
    .catch((e: Error) => ({ text: '', error: e.message }));
}
