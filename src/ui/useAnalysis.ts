// The current draft, analysed with the user's settings. Shared by Result and Explain.
import { useSQLiteContext } from 'expo-sqlite';
import { useMemo } from 'react';

import { getPrefs, ingredientStore } from '../data/db';
import { activeRubric } from '../data/rubricStore';
import { analyse } from '../pipeline';
import { useDataVersion } from '../state/dataVersion';
import { getDraft } from '../state/draft';

export function useAnalysis() {
  const db = useSQLiteContext();
  const draft = getDraft();
  const dataVersion = useDataVersion();
  const prefs = useMemo(() => getPrefs(db), [db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const rubric = useMemo(() => activeRubric(db), [db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  // Recreated when the database changes (unknowns resolved online), so results re-score.
  const store = useMemo(() => ingredientStore(db), [db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const useType = draft.useType ?? 'leave-on';
  const analysis = useMemo(
    () => analyse({
      ingredientsText: draft.text, useType, homeMarket: prefs.homeMarket, prefs: { avoid: prefs.avoid, sensitivities: prefs.sensitivities },
      nutriments: draft.nutriments, foodCategory: draft.foodCategory,
    }, store, rubric),
    [draft, useType, prefs, store, rubric],
  );
  return { db, draft, prefs, store, useType, analysis, rubric };
}
