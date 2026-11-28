// History: past scans, re-scored under the current rubric every time you open it.
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, SectionList, StyleSheet, Text, View } from 'react-native';

import { deleteScan, getPrefs, ingredientStore, listScans, type ScanRow } from '../src/data/db';
import { activeRubric } from '../src/data/rubricStore';
import type { BandId, UseType } from '../src/engine/types';
import { analyse } from '../src/pipeline';
import { useDataVersion } from '../src/state/dataVersion';
import { setDraft } from '../src/state/draft';
import { scoreColor } from '../src/ui/bits';
import { Empty, GradeBadge, Input, Ionicons, Pill, ScoreRing, Segmented, type IconName } from '../src/ui/kit';
import { bandLabel, colors, radius, space, type, useShort } from '../src/ui/theme';

type Band = BandId | 'unknown';
type Kind = 'all' | 'food' | 'care';
type Sort = 'newest' | 'best' | 'worst';
const BANDS: Band[] = ['great', 'good', 'caution', 'avoid', 'unknown'];
const METHOD_ICON: Record<string, IconName> = { barcode: 'barcode-outline', 'label photo': 'camera-outline', typed: 'create-outline' };

interface Scored { row: ScanRow; score: number | null; band: BandId | null; incomplete: boolean; grade?: string; alert: boolean }

/** "Today", "Yesterday", "This week", then month names. */
function dayGroup(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'This week';
  return d.toLocaleDateString(undefined, { month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

export default function History() {
  const db = useSQLiteContext();
  const [rows, setRows] = useState<ScanRow[]>([]);
  const [query, setQuery] = useState('');
  const [bands, setBands] = useState<Band[]>([]);
  const [kind, setKind] = useState<Kind>('all');
  const [sort, setSort] = useState<Sort>('newest');

  useFocusEffect(useCallback(() => { setRows(listScans(db)); }, [db]));

  const dataVersion = useDataVersion();
  const scored = useMemo<Scored[]>(() => {
    const store = ingredientStore(db);
    const prefs = getPrefs(db);
    const rubric = activeRubric(db);
    return rows.map((r) => {
      const a = analyse({ ingredientsText: r.ingredientsRaw, useType: r.useType, homeMarket: prefs.homeMarket, prefs: { avoid: prefs.avoid, sensitivities: prefs.sensitivities }, nutriments: r.nutriments, foodCategory: r.foodCategory }, store, rubric);
      return { row: r, score: a.ingredients.score, band: a.ingredients.band, incomplete: a.ingredients.incomplete, grade: a.nutrition?.grade, alert: a.ingredients.alerts.length > 0 };
    });
  }, [rows, db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const isKind = (u: UseType) => kind === 'all' || (kind === 'food') === (u === 'ingested');
  const q = query.trim().toLowerCase();
  const matchesText = (x: Scored) => !q || `${x.row.name ?? ''} ${x.row.brand ?? ''} ${x.row.ingredientsRaw}`.toLowerCase().includes(q);
  const pool = scored.filter((x) => isKind(x.row.useType) && matchesText(x));
  const counts = Object.fromEntries(BANDS.map((b) => [b, pool.filter((x) => (x.band ?? 'unknown') === b).length])) as Record<Band, number>;
  const shown = pool.filter((x) => !bands.length || bands.includes(x.band ?? 'unknown'));

  const sections = useMemo(() => {
    if (sort !== 'newest') {
      const v = (x: Scored) => x.score ?? (sort === 'best' ? -1 : 101);
      return [{ title: sort === 'best' ? 'Best first' : 'Worst first', data: [...shown].sort((a, b) => (sort === 'best' ? v(b) - v(a) : v(a) - v(b))) }];
    }
    const out: { title: string; data: Scored[] }[] = [];
    for (const x of shown) {
      const title = dayGroup(x.row.timestamp);
      if (out.at(-1)?.title !== title) out.push({ title, data: [] });
      out.at(-1)!.data.push(x);
    }
    return out;
  }, [shown, sort]);

  const toggleBand = (b: Band) => setBands((cur) => (cur.includes(b) ? cur.filter((x) => x !== b) : [...cur, b]));

  const open = (r: ScanRow) => {
    setDraft({
      method: r.method, barcode: r.barcode, name: r.name, brand: r.brand, text: r.ingredientsRaw, useType: r.useType, source: r.source, sourceUrl: r.sourceUrl,
      nutriments: r.nutriments, foodCategory: r.foodCategory, novaGroup: r.novaGroup, photoUri: r.photoPath, scanId: r.id,
    });
    router.push('/result');
  };

  const remove = (r: ScanRow) =>
    Alert.alert('Delete this scan?', r.name ?? 'Unnamed scan', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { deleteScan(db, r.id); setRows(listScans(db)); } },
    ]);

  if (!rows.length) {
    return (
      <View style={styles.page}>
        <Empty icon="time-outline" title="No scans yet">Everything you scan is kept here and re-scored whenever the rules or the database change.</Empty>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <View style={styles.controls}>
        <Input icon="search" value={query} onChangeText={setQuery} onClear={() => setQuery('')} placeholder="Search name, brand or ingredient" autoCorrect={false} />
        <Segmented value={kind} onChange={setKind} options={[{ value: 'all', label: 'All' }, { value: 'food', label: 'Food' }, { value: 'care', label: 'Personal care' }]} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} keyboardShouldPersistTaps="handled">
          {BANDS.map((b) => (
            <Pill key={b} label={`${b === 'unknown' ? 'No score' : bandLabel[b]} ${counts[b]}`} selected={bands.includes(b)} onPress={() => toggleBand(b)} />
          ))}
          <View style={styles.divider} />
          <Pill icon="swap-vertical" label={sort === 'newest' ? 'Newest' : sort === 'best' ? 'Best' : 'Worst'} onPress={() => setSort(sort === 'newest' ? 'best' : sort === 'best' ? 'worst' : 'newest')} />
        </ScrollView>
      </View>
      <SectionList
        sections={sections}
        keyExtractor={(x) => String(x.row.id)}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        renderSectionHeader={({ section }) => <Text style={[type.label, styles.header]}>{section.title}</Text>}
        ListEmptyComponent={<Empty icon="search" title="Nothing matches">Try another word or clear the filters.</Empty>}
        ListFooterComponent={shown.length ? <Text style={[type.small, styles.footer]}>{shown.length} of {rows.length} scans · long press one to delete it</Text> : undefined}
        renderItem={({ item: x }) => (
          <Pressable style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]} onPress={() => open(x.row)} onLongPress={() => remove(x.row)} accessibilityHint="Opens the result. Long press to delete.">
            <View style={x.incomplete && styles.greyed}><ScoreRing score={x.score} color={scoreColor(x.score)} size={46} /></View>
            <View style={styles.rowBody}>
              <Text style={type.h} numberOfLines={1}>{x.row.name ?? x.row.ingredientsRaw.slice(0, 40)}</Text>
              <View style={styles.meta}>
                <Ionicons name={METHOD_ICON[x.row.method] ?? 'ellipse-outline'} size={13} color={colors.muted} />
                <Text style={type.small} numberOfLines={1}>
                  {[x.row.brand, useShort[x.row.useType], x.incomplete ? 'Incomplete' : null].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </View>
            {x.alert && <Ionicons name="warning" size={18} color={colors.danger} accessibilityLabel="Contains something you avoid" />}
            {x.grade && <GradeBadge grade={x.grade} />}
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  controls: { paddingHorizontal: space.lg, paddingTop: space.md, gap: space.sm },
  filters: { gap: 6, alignItems: 'center', paddingVertical: 2 },
  divider: { width: 1, height: 20, backgroundColor: colors.line, marginHorizontal: 4 },
  list: { paddingHorizontal: space.lg, paddingBottom: 40, gap: space.sm },
  header: { marginTop: space.md, marginBottom: 2 },
  footer: { textAlign: 'center', marginTop: space.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: space.md },
  greyed: { opacity: 0.45 },
  rowBody: { flex: 1, gap: 2 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
