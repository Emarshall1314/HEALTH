// The current draft, analysed with the user's settings. Shared by Result and Explain.
import { useSQLiteContext } from 'expo-sqlite';
import { useMemo } from 'react';

import { getPrefs, ingredientStore } from '../data/db';
import { analyse } from '../pipeline';
import { useDataVersion } from '../state/dataVersion';
import { getDraft } from '../state/draft';

export function useAnalysis() {
  const db = useSQLiteContext();
  const draft = getDraft();
  const prefs = useMemo(() => getPrefs(db), [db]);
  const dataVersion = useDataVersion();
  // Recreated when the database changes (unknowns resolved online), so results re-score.
  const store = useMemo(() => ingredientStore(db), [db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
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
