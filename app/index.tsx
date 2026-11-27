// Phase 0 placeholder: proves the engine runs on the phone. Real screens come in Phase 3-4.
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { testStoreData } from '../fixtures/testStore';
import { MemoryStore, match, parse, scoreProduct } from '../src/engine';
import { openDb } from '../src/data/db';

const LABEL = 'Ingredients: Water (Aqua), Glycerin, Cetearyl Alcohol, Fragrance (Parfum), Phenoxyethanol, BHA.';

export default function Home() {
  const [dbStatus, setDbStatus] = useState('opening database…');
  const store = new MemoryStore(testStoreData);
  const result = scoreProduct(match(parse(LABEL).items, store), store, {
    useType: 'leave-on', homeMarket: 'US', today: new Date().toISOString().slice(0, 10),
  });

  useEffect(() => {
    openDb()
      .then(async (db) => {
        const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
        setDbStatus(`SQLite ready, schema v${row?.user_version}`);
      })
      .catch((e) => setDbStatus(`SQLite error: ${String(e)}`));
  }, []);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.small}>{dbStatus}</Text>
      <Text style={styles.small}>Worked example (moisturizer)</Text>
      <Text style={styles.score}>{result.score}</Text>
      <Text>{result.band} · confidence {result.confidence.toFixed(2)}</Text>
      <Text style={styles.headline}>{result.headline}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 24, gap: 8 },
  small: { color: '#666' },
  score: { fontSize: 64, fontWeight: '700' },
  headline: { marginTop: 12 },
});
