// History: past scans, re-scored under the current rubric every time you open it.
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { deleteScan, getPrefs, ingredientStore, listScans, type ScanRow } from '../src/data/db';
import { activeRubric } from '../src/data/rubricStore';
import type { BandId } from '../src/engine/types';
import { analyse } from '../src/pipeline';
import { useDataVersion } from '../src/state/dataVersion';
import { setDraft } from '../src/state/draft';
import { ago, scoreColor } from '../src/ui/bits';
import { bandLabel, colors, useLabel } from '../src/ui/theme';

type Filter = 'all' | BandId | 'unknown';
const FILTERS: Filter[] = ['all', 'great', 'good', 'caution', 'avoid', 'unknown'];

export default function History() {
  const db = useSQLiteContext();
  const [rows, setRows] = useState<ScanRow[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  useFocusEffect(useCallback(() => { setRows(listScans(db)); }, [db]));

  const dataVersion = useDataVersion();
  const scored = useMemo(() => {
    const store = ingredientStore(db);
    const prefs = getPrefs(db);
    const rubric = activeRubric(db);
    return rows.map((r) => {
      const a = analyse({ ingredientsText: r.ingredientsRaw, useType: r.useType, homeMarket: prefs.homeMarket, prefs: { avoid: prefs.avoid, sensitivities: prefs.sensitivities }, nutriments: r.nutriments, foodCategory: r.foodCategory }, store, rubric);
      return { row: r, score: a.ingredients.score, band: a.ingredients.band, incomplete: a.ingredients.incomplete, nutrition: a.nutrition, alert: a.ingredients.alerts.length > 0 };
    });
  }, [rows, db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = scored.filter((x) => {
    const q = query.trim().toLowerCase();
    const text = `${x.row.name ?? ''} ${x.row.brand ?? ''} ${x.row.ingredientsRaw}`.toLowerCase();
    if (q && !text.includes(q)) return false;
    if (filter === 'all') return true;
    if (filter === 'unknown') return x.band === null;
    return x.band === filter;
  });

  const open = (r: ScanRow) => {
    setDraft({
      method: r.method, barcode: r.barcode, name: r.name, brand: r.brand, text: r.ingredientsRaw, useType: r.useType, source: r.source,
      nutriments: r.nutriments, foodCategory: r.foodCategory, novaGroup: r.novaGroup, photoUri: r.photoPath, scanId: r.id,
    });
    router.push('/result');
  };

  const remove = (r: ScanRow) =>
    Alert.alert('Delete this scan?', r.name ?? 'Unnamed scan', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { deleteScan(db, r.id); setRows(listScans(db)); } },
    ]);

  return (
    <View style={styles.page}>
      <View style={styles.controls}>
        <TextInput style={styles.search} value={query} onChangeText={setQuery} placeholder="Search name or ingredient" placeholderTextColor={colors.muted} autoCorrect={false} />
        <View style={styles.filters}>
          {FILTERS.map((f) => (
            <Pressable key={f} onPress={() => setFilter(f)} style={[styles.filter, filter === f && styles.filterOn]}>
              <Text style={[styles.filterText, filter === f && styles.filterTextOn]}>{f === 'all' ? 'All' : f === 'unknown' ? 'Unknown' : bandLabel[f]}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <FlatList
        data={shown}
        keyExtractor={(x) => String(x.row.id)}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={styles.empty}>{rows.length ? 'Nothing matches.' : 'No scans yet.'}</Text>}
        renderItem={({ item: x }) => (
          <Pressable style={styles.row} onPress={() => open(x.row)} onLongPress={() => remove(x.row)} accessibilityHint="Opens the result. Long press to delete.">
            <View style={[styles.score, { borderColor: scoreColor(x.score) }, x.incomplete && styles.greyed]}>
              <Text style={[styles.scoreText, { color: scoreColor(x.score) }]}>{x.score ?? '?'}</Text>
            </View>
            <View style={styles.rowBody}>
              <Text style={styles.name} numberOfLines={1}>{x.alert ? '⚠ ' : ''}{x.row.name ?? x.row.ingredientsRaw.slice(0, 40)}</Text>
              <Text style={styles.meta} numberOfLines={1}>
                {useLabel[x.row.useType].split(' (')[0]} · {x.row.method} · {ago(x.row.timestamp)}{x.nutrition ? ` · Nutri-Score ${x.nutrition.grade}` : ''}
              </Text>
            </View>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  controls: { padding: 12, gap: 8 },
  search: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 10, fontSize: 16, color: colors.text },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  filter: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  filterOn: { borderColor: colors.accent, borderWidth: 2 },
  filterText: { color: colors.text },
  filterTextOn: { fontWeight: '700' },
  list: { padding: 12, gap: 8 },
  empty: { color: colors.muted, textAlign: 'center', marginTop: 40 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: 10, borderWidth: 1, borderColor: colors.line, padding: 10 },
  score: { width: 48, height: 48, borderRadius: 24, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
  greyed: { opacity: 0.5 },
  scoreText: { fontSize: 18, fontWeight: '800' },
  rowBody: { flex: 1, gap: 2 },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  meta: { color: colors.muted, fontSize: 13 },
});
