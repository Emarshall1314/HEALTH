// The current draft, analysed with the user's settings. Shared by Result and Explain.
import { useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useMemo, useState } from 'react';

import { getDiets, getPrefs, ingredientStore } from '../data/db';
import { dietFit, dietList } from '../engine/diet';
import { activeRubric } from '../data/rubricStore';
import { analyse } from '../pipeline';
import { useDataVersion } from '../state/dataVersion';
import { getDraft } from '../state/draft';

export function useAnalysis() {
  const db = useSQLiteContext();
  // The draft lives outside React: re-read it whenever this screen comes back into view (after editing nutrition, say).
  const [, setFocusTick] = useState(0);
  useFocusEffect(useCallback(() => { setFocusTick((t) => t + 1); }, []));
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
  const diets = useMemo(() => getDiets(db), [db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const dietFits = useMemo(() => {
    if (useType !== 'ingested') return [];
    const defs = dietList(rubric).filter((d) => diets.includes(d.id));
    return defs.map((d) => dietFit(d, analysis.ingredients, { nutriments: draft.nutriments, novaGroup: draft.novaGroup }, rubric));
  }, [useType, rubric, diets, analysis, draft]);
  return { db, draft, prefs, store, useType, analysis, rubric, diets, dietFits };
}
