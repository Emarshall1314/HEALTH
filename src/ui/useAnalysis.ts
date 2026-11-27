// The current draft, analysed with the user's settings. Shared by Result and Explain.
import { useSQLiteContext } from 'expo-sqlite';
import { useMemo } from 'react';

import { getPrefs, ingredientStore } from '../data/db';
import { analyse } from '../pipeline';
import { getDraft } from '../state/draft';

export function useAnalysis() {
  const db = useSQLiteContext();
  const draft = getDraft();
  const prefs = useMemo(() => getPrefs(db), [db]);
  const store = useMemo(() => ingredientStore(db), [db]);
  const useType = draft.useType ?? 'leave-on';
  const analysis = useMemo(
    () => analyse({
      ingredientsText: draft.text, useType, homeMarket: prefs.homeMarket, prefs: { avoidList: prefs.avoidList },
      nutriments: draft.nutriments, foodCategory: draft.foodCategory,
    }, store),
    [draft, useType, prefs, store],
  );
  return { db, draft, prefs, store, useType, analysis };
}
