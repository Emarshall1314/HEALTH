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
  /** source 'web': the page the ingredient list was found on (it wasn't on the product or in the open databases). */
  sourceUrl?: string;
  nutriments?: Nutriments | null;
  foodCategory?: FoodCategory | null;
  novaGroup?: number;
  photoUri?: string;
  /** The box you confirmed, cut from the photo (for reading it again with a backup reader). */
  cropUri?: string;
  /** Who read the text: the phone, or a backup reader (Google Cloud Vision, your AI). */
  readBy?: 'phone' | 'google' | 'ai';
  /** OCR of the nutrition panel, before you check it in the form. */
  nutritionOcr?: string;
  /** Label photos joined into the text so far, and what the last join changed (shown on the check screen). */
  photos?: number;
  lastJoin?: { added: number; improved: number };
  /** Bumped whenever something other than the check screen rewrites the text (a joined photo). */
  textRev?: number;
  /** History row for this scan, once saved; later changes update it instead of adding another. */
  scanId?: number;
  /** When the product data was fetched (barcode path), to show how old crowd data is. */
  fetchedAt?: string;
}

let current: Draft = { method: 'typed', text: '', useType: null };

export const getDraft = () => current;
export const setDraft = (d: Draft) => { current = d; };
export const updateDraft = (patch: Partial<Draft>) => { current = { ...current, ...patch }; };
export const resetDraft = (patch: Partial<Draft> = {}) => { current = { method: 'typed', text: '', useType: null, ...patch }; };
