// An ingredient's profile: cached copy straight away, otherwise what the database knows while the
// app looks it up online (Wikipedia, then your AI if set up).
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';

import type { Ingredient } from '../engine/types';
import { cachedAbout, fetchAbout, offlineAbout, type About } from '../lookup/about';
import { activeLlmConfig } from '../lookup/llm/settings';

export function useAbout(ing: (Ingredient & { wikidata?: string | null }) | undefined): { about: About | null; loading: boolean } {
  const db = useSQLiteContext();
  const [about, setAbout] = useState<About | null>(null);
  const [loading, setLoading] = useState(false);
  const id = ing?.id;

  useEffect(() => {
    if (!ing) return;
    let alive = true;
    Promise.resolve().then(async () => {
      const cached = cachedAbout(db, ing.id);
      if (!alive) return;
      setAbout(cached ?? offlineAbout(ing));
      if (cached) return;
      setLoading(true);
      try {
        const fresh = await fetchAbout(db, ing, { llm: await activeLlmConfig(db) });
        if (alive) setAbout(fresh);
      } catch {
        // offline or nothing found: keep what the database knows
      } finally {
        if (alive) setLoading(false);
      }
    });
    return () => { alive = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  return { about, loading };
}
