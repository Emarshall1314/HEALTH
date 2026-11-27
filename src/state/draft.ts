// The scan in progress, shared by the screens (Scan -> Lookup | Crop -> Review -> Result).
import type { FoodCategory, Nutriments } from '../engine/nutrition';
import type { UseType } from '../engine/types';
import type { ScanMethod } from '../data/db';

export interface Draft {
  method: ScanMethod;
  barcode?: string;
  name?: string;
  brand?: string;
  /** Ingredient text: from the database, OCR (after your edits), or typed. */
  text: string;
  /** null = not chosen yet: the review screen asks once. */
  useType: UseType | null;
  source?: string;
  nutriments?: Nutriments | null;
  foodCategory?: FoodCategory | null;
  novaGroup?: number;
  photoUri?: string;
  /** OCR of the nutrition panel, before you check it in the form. */
  nutritionOcr?: string;
  /** Set once the scan is in history, so revisiting the result doesn't log it twice. */
  scanRecorded?: boolean;
}

let current: Draft = { method: 'typed', text: '', useType: null };

export const getDraft = () => current;
export const setDraft = (d: Draft) => { current = d; };
export const updateDraft = (patch: Partial<Draft>) => { current = { ...current, ...patch }; };
export const resetDraft = (patch: Partial<Draft> = {}) => { current = { method: 'typed', text: '', useType: null, ...patch }; };
