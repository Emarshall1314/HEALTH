// Ingredients the AI assessed: what it found and where. Nothing here needs your review;
// "Don't use" is there if one looks wrong.
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { bumpDataVersion } from '../src/state/dataVersion';
import { ago } from '../src/ui/bits';
import { colors } from '../src/ui/theme';

type Row = { id: string; canonical_name: string; evidence_level: string; assessed_at: string | null; summary: string | null; flags: number };

export default function AiEntries() {
  const db = useSQLiteContext();
  const load = () => db.getAllSync<Row>(
    `SELECT i.id, i.canonical_name, i.evidence_level, i.assessed_at, i.summary,
            (SELECT count(*) FROM flags f WHERE f.ingredient_id = i.id) AS flags
     FROM ingredients i WHERE i.origin = 'LLM' AND i.status != 'rejected' ORDER BY i.assessed_at DESC`);
  const [rows, setRows] = useState<Row[]>(load);

  const reject = (r: Row) => Alert.alert(`Stop using ${r.canonical_name}?`, 'It will show as unknown again.', [
    { text: 'Cancel', style: 'cancel' },
    { text: "Don't use", style: 'destructive', onPress: () => { db.runSync("UPDATE ingredients SET status = 'rejected' WHERE id = ?", r.id); bumpDataVersion(); setRows(load()); } },
  ]);

  return (
    <FlatList
      style={styles.page}
      contentContainerStyle={styles.list}
      data={rows}
      keyExtractor={(r) => r.id}
      ListEmptyComponent={<Text style={styles.empty}>None yet. Ingredients the AI looks up appear here.</Text>}
      renderItem={({ item: r }) => (
        <Pressable style={styles.row} onPress={() => router.push({ pathname: '/ingredient', params: { id: r.id } })} onLongPress={() => reject(r)}>
          <Text style={styles.name}>{r.canonical_name}</Text>
          <Text style={styles.meta}>Evidence: {r.evidence_level} · {r.flags} flag(s) · checked {ago(r.assessed_at ?? undefined)}</Text>
          {r.summary && <Text style={styles.summary} numberOfLines={2}>{r.summary}</Text>}
        </Pressable>
      )}
      ListFooterComponent={rows.length ? <View><Text style={styles.empty}>Tap for details and sources. Long press to stop using one.</Text></View> : undefined}
    />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  list: { padding: 12, gap: 8 },
  empty: { color: colors.muted, textAlign: 'center', marginTop: 24 },
  row: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 12, gap: 4 },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  meta: { color: colors.muted, fontSize: 13 },
  summary: { color: colors.text },
});
