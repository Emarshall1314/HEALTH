// Result (basic version; Phase 4 adds the full "how was this calculated" detail and history).
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useMemo, useRef } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { getPrefs, ingredientStore, recordScan, recordUnknowns, saveProduct } from '../src/data/db';
import { analyse } from '../src/pipeline';
import { getDraft, resetDraft, updateDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { bandLabel, colors, useLabel } from '../src/ui/theme';

export default function Result() {
  const db = useSQLiteContext();
  const draft = getDraft();
  const prefs = useMemo(() => getPrefs(db), [db]);
  const useType = draft.useType ?? 'leave-on';
  const a = useMemo(
    () => analyse({
      ingredientsText: draft.text, useType, homeMarket: prefs.homeMarket, prefs: { avoidList: prefs.avoidList },
      nutriments: draft.nutriments, foodCategory: draft.foodCategory,
    }, ingredientStore(db)),
    [db, draft, useType, prefs],
  );

  // Save once: the product (label text wins over database text), the scan, and the unknowns.
  const saved = useRef(false);
  useEffect(() => {
    if (saved.current) return;
    saved.current = true;
    if (draft.barcode) {
      saveProduct(db, {
        barcode: draft.barcode, name: draft.name ?? 'Unnamed product', ...(draft.brand && { brand: draft.brand }),
        productType: useType === 'ingested' ? 'food' : 'beauty', useType, ingredientsRaw: draft.text,
        source: draft.method === 'label photo' ? 'label photo' : draft.method === 'typed' ? 'typed' : (draft.source ?? 'OFF'),
        fetchedAt: new Date().toISOString(), nutriments: draft.nutriments ?? null, foodCategory: draft.foodCategory ?? null,
        ...(draft.novaGroup !== undefined && { novaGroup: draft.novaGroup }),
      });
    }
    if (!draft.scanRecorded) {
      recordScan(db, draft.barcode ?? null, draft.method, draft.photoUri);
      recordUnknowns(db, a.ingredients.unknowns);
      updateDraft({ scanRecorded: true });
    }
  }, [db, draft, a, useType]);

  const s = a.ingredients;
  const bandColor = s.band ? colors.band[s.band] : colors.unknown;
  const isFood = useType === 'ingested';

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      {draft.name && <Text style={styles.title}>{draft.name}{draft.brand ? ` · ${draft.brand}` : ''}</Text>}
      <Text style={styles.muted}>
        {useLabel[useType]} · from {draft.method === 'barcode' ? (draft.source ?? 'database') : draft.method}
      </Text>

      {s.alerts.map((al) => <Text key={al} style={styles.alert}>⚠ {al}</Text>)}

      <View style={styles.scores}>
        <View style={[styles.scoreCard, s.incomplete && styles.greyed]}>
          <Text style={styles.scoreLabel}>Ingredients</Text>
          <Text style={[styles.score, { color: bandColor }]}>{s.score ?? '?'}</Text>
          <Text style={[styles.band, { color: bandColor }]}>{s.band ? bandLabel[s.band] : 'Unknown'}{s.incomplete ? ' · Incomplete' : ''}</Text>
          <Text style={styles.muted}>Confidence {Math.round(s.confidence * 100)}%</Text>
        </View>
        {isFood && (
          <View style={styles.scoreCard}>
            <Text style={styles.scoreLabel}>Nutrition</Text>
            {a.nutrition ? (
              <>
                <Text style={[styles.score, { color: colors.band[a.nutrition.band] }]}>{a.nutrition.score}</Text>
                <Text style={[styles.band, { color: colors.band[a.nutrition.band] }]}>Nutri-Score {a.nutrition.grade}</Text>
              </>
            ) : (
              <Text style={styles.muted}>No nutrition data</Text>
            )}
            {draft.novaGroup !== undefined && <Text style={styles.nova}>NOVA {draft.novaGroup}</Text>}
          </View>
        )}
      </View>
      <Text style={styles.headline}>{s.headline}</Text>

      {s.topConcerns.length > 0 && (
        <View style={styles.block}>
          <Text style={styles.h}>Top concerns</Text>
          {s.topConcerns.map((c) => <Text key={c.ingredient} style={styles.body}>• {c.ingredient}: {c.concern.label}</Text>)}
        </View>
      )}

      {s.bannedElsewhere.length > 0 && (
        <View style={styles.block}>
          <Text style={styles.h}>Banned elsewhere</Text>
          {s.bannedElsewhere.map((n) => <Text key={`${n.ingredientId}${n.market}${n.use}`} style={styles.body}>• {n.text}</Text>)}
        </View>
      )}

      <View style={styles.block}>
        <Text style={styles.h}>Ingredients in label order</Text>
        <View style={styles.chips}>
          {s.items.filter((i) => !i.isParent).map((i, idx) => {
            const c = i.score ? (i.score.score >= 80 ? colors.band.great : i.score.score >= 60 ? colors.band.good : i.score.score >= 40 ? colors.band.caution : colors.band.avoid) : colors.unknown;
            return (
              <View key={idx} style={[styles.chip, { borderColor: c }]}>
                <Text style={[styles.chipText, !i.score && { color: colors.unknown }]}>{i.score?.name ?? i.name}{i.score ? '' : ' (unknown)'}</Text>
              </View>
            );
          })}
        </View>
      </View>

      {isFood && !a.nutrition && <Button label="Photograph the nutrition panel" onPress={() => router.push({ pathname: '/', params: { mode: 'nutrition' } })} />}
      {draft.method === 'barcode' && <Button label="Verify with a label photo" kind="secondary" onPress={() => router.push({ pathname: '/', params: { mode: 'label', keep: '1' } })} />}
      <Button label="Change product type or text" kind="secondary" onPress={() => router.push('/review')} />
      <Button label="Scan another" kind="secondary" onPress={() => { resetDraft(); router.dismissTo('/'); }} />
      <Text style={styles.disclaimer}>A decision aid for personal use, not medical advice. Hazard listings say what can cause harm, not that it does at the amounts in this product.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  muted: { color: colors.muted },
  alert: { backgroundColor: '#FDECEA', color: colors.danger, padding: 10, borderRadius: 8, fontWeight: '600' },
  scores: { flexDirection: 'row', gap: 10 },
  scoreCard: { flex: 1, backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.line, padding: 14, alignItems: 'center', gap: 2 },
  greyed: { opacity: 0.55 },
  scoreLabel: { color: colors.muted, fontWeight: '600' },
  score: { fontSize: 52, fontWeight: '800' },
  band: { fontWeight: '700' },
  nova: { marginTop: 6, color: colors.text, borderWidth: 1, borderColor: colors.line, borderRadius: 6, paddingHorizontal: 6 },
  headline: { fontSize: 16, color: colors.text, fontWeight: '600' },
  block: { gap: 6 },
  h: { fontSize: 15, fontWeight: '700', color: colors.text },
  body: { color: colors.text, lineHeight: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1.5, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: colors.card },
  chipText: { color: colors.text },
  disclaimer: { color: colors.muted, fontSize: 12, marginTop: 8 },
});
