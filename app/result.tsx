// Result: big score and band, confidence, a one-line reason, top 3 concerns, every ingredient as a
// coloured chip in label order. Foods show Ingredients and Nutrition side by side, never combined.
// Tap a score for how it was calculated, or an ingredient for its detail.
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { recordScan, recordUnknowns, saveProduct, updateScan, type ScanSnapshot } from '../src/data/db';
import { resolveInBackground, useResolving } from '../src/lookup/background';
import { getDraft, resetDraft, updateDraft } from '../src/state/draft';
import { ago, ConfidenceMeter, scoreColor, Section, SourceLink } from '../src/ui/bits';
import { Button } from '../src/ui/Button';
import { bandLabel, colors, useLabel } from '../src/ui/theme';
import { useAnalysis } from '../src/ui/useAnalysis';

const SOURCE_NAMES: Record<string, string> = { OFF: 'Open Food Facts', OBF: 'Open Beauty Facts', OPF: 'Open Products Facts', OPFF: 'Open Pet Food Facts' };

export default function Result() {
  const { db, draft, useType, analysis: a } = useAnalysis();
  const lookingUp = useResolving();

  // Save: the product (label text wins over database text), the scan snapshot, and the unknowns.
  useEffect(() => {
    const d = getDraft();
    const snapshot: ScanSnapshot = {
      ...(d.barcode && { barcode: d.barcode }), method: d.method, ...(d.photoUri && { photoPath: d.photoUri }), name: d.name, brand: d.brand,
      ingredientsRaw: d.text, useType, source: d.method === 'barcode' ? d.source : d.method, nutriments: d.nutriments ?? null,
      foodCategory: d.foodCategory ?? null, ...(d.novaGroup !== undefined && { novaGroup: d.novaGroup }),
    };
    if (d.barcode) {
      saveProduct(db, {
        barcode: d.barcode, name: d.name ?? 'Unnamed product', ...(d.brand && { brand: d.brand }),
        productType: useType === 'ingested' ? 'food' : 'beauty', useType, ingredientsRaw: d.text,
        source: d.method === 'barcode' ? (d.source ?? 'OFF') : d.method, fetchedAt: d.fetchedAt ?? new Date().toISOString(),
        nutriments: d.nutriments ?? null, foodCategory: d.foodCategory ?? null, ...(d.novaGroup !== undefined && { novaGroup: d.novaGroup }),
      });
    }
    if (d.scanId === undefined) {
      updateDraft({ scanId: recordScan(db, snapshot) });
      recordUnknowns(db, a.ingredients.unknowns);
      if (a.ingredients.unknowns.length) resolveInBackground(db);
    } else {
      updateScan(db, d.scanId, snapshot);
    }
  }, [db, useType, a]);

  const s = a.ingredients;
  const isFood = useType === 'ingested';
  const leaves = s.items.filter((i) => !i.isParent);
  const crowd = draft.method === 'barcode';

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      {draft.name && <Text style={styles.title}>{draft.name}{draft.brand ? ` · ${draft.brand}` : ''}</Text>}
      <Text style={styles.muted}>
        {useLabel[useType]} · {crowd
          ? `ingredients from ${SOURCE_NAMES[draft.source ?? 'OFF'] ?? draft.source} (crowd data${draft.fetchedAt ? `, fetched ${ago(draft.fetchedAt)}` : ''})`
          : draft.method === 'label photo' ? 'ingredients from your label photo' : 'ingredients you typed'}
      </Text>

      {s.alerts.map((al) => <Text key={al} style={styles.alert}>⚠ {al}</Text>)}

      <View style={styles.scores}>
        <Pressable style={[styles.card, s.incomplete && styles.greyed]} onPress={() => router.push({ pathname: '/explain', params: { kind: 'ingredients' } })} accessibilityRole="button" accessibilityHint="Shows how this score was calculated">
          <Text style={styles.cardLabel}>Ingredients</Text>
          <Text style={[styles.score, { color: scoreColor(s.score) }]}>{s.score ?? '?'}</Text>
          <Text style={[styles.band, { color: scoreColor(s.score) }]}>{s.band ? bandLabel[s.band] : 'Unknown'}</Text>
          {s.incomplete && <Text style={styles.incomplete}>Incomplete</Text>}
          <ConfidenceMeter value={s.confidence} />
          <Text style={styles.how}>How? ›</Text>
        </Pressable>
        {isFood && (
          <Pressable style={styles.card} disabled={!a.nutrition} onPress={() => router.push({ pathname: '/explain', params: { kind: 'nutrition' } })} accessibilityRole="button">
            <Text style={styles.cardLabel}>Nutrition</Text>
            {a.nutrition ? (
              <>
                <Text style={[styles.score, { color: colors.band[a.nutrition.band] }]}>{a.nutrition.score}</Text>
                <Text style={[styles.band, { color: colors.band[a.nutrition.band] }]}>Nutri-Score {a.nutrition.grade}</Text>
                <Text style={styles.how}>How? ›</Text>
              </>
            ) : (
              <Text style={[styles.muted, styles.center]}>No nutrition data</Text>
            )}
            {draft.novaGroup !== undefined && <Text style={styles.nova} accessibilityLabel={`NOVA processing group ${draft.novaGroup} of 4`}>NOVA {draft.novaGroup}</Text>}
          </Pressable>
        )}
      </View>

      <Text style={styles.headline}>{s.headline}</Text>

      {s.topConcerns.length > 0 && (
        <Section title="Top concerns">
          {s.topConcerns.map((c) => {
            const id = leaves.find((l) => l.score?.name === c.ingredient)?.score?.ingredientId;
            return (
              <Pressable key={c.ingredient} onPress={() => id && router.push({ pathname: '/ingredient', params: { id, use: useType } })}>
                <Text style={styles.body}><Text style={styles.bold}>{c.ingredient}</Text>: {c.concern.label} ›</Text>
              </Pressable>
            );
          })}
        </Section>
      )}

      {s.bannedElsewhere.length > 0 && (
        <Section title="Banned or restricted elsewhere">
          {s.bannedElsewhere.map((n) => (
            <View key={`${n.ingredientId}${n.market}${n.use}${n.status}`} style={styles.note}>
              <Text style={styles.body}>{n.text}</Text>
              <Text style={styles.small}>{n.reason}{n.coversThisUse ? '' : ' (a different use from this product: shown so you know)'}</Text>
              <SourceLink url={n.source_url} asOf={n.as_of} />
            </View>
          ))}
        </Section>
      )}

      <Section title="Ingredients in label order">
        <Text style={styles.small}>Grey = not in the database yet: unknown, not safe. Tap any ingredient for details.</Text>
        {lookingUp && s.unknowns.length > 0 && <Text style={styles.small}>Looking up {s.unknowns.length} unknown ingredient{s.unknowns.length === 1 ? '' : 's'} online…</Text>}
        {!lookingUp && s.unknowns.length > 0 && <Text style={styles.small}>{"Unknown ingredients are looked up again automatically when you're online."}</Text>}
        <View style={styles.chips}>
          {leaves.map((i, idx) => (
            <Pressable
              key={idx} disabled={!i.score}
              onPress={() => i.score && router.push({ pathname: '/ingredient', params: { id: i.score.ingredientId, use: useType } })}
              style={[styles.chip, { borderColor: scoreColor(i.score?.score) }]}
            >
              <Text style={[styles.chipText, !i.score && { color: colors.unknown }]}>
                {i.score ? i.score.name : i.name}{i.match.method === 'variant' || i.match.method === 'fuzzy' ? ' ≈' : ''}
              </Text>
            </Pressable>
          ))}
        </View>
      </Section>

      {a.parsed.mayContain.length > 0 && <Text style={styles.small}>May contain (not scored): {a.parsed.mayContain.join(', ')}</Text>}

      {isFood && !a.nutrition && <Button label="Photograph the nutrition panel" onPress={() => router.push({ pathname: '/', params: { mode: 'nutrition' } })} />}
      {crowd && <Button label="Verify with a label photo" kind="secondary" onPress={() => router.push({ pathname: '/', params: { mode: 'label', keep: '1' } })} />}
      <Button label="Change product type or text" kind="secondary" onPress={() => router.push('/review')} />
      <Button label="Scan another" kind="secondary" onPress={() => { resetDraft(); router.dismissTo('/'); }} />
      <Text style={styles.disclaimer}>A decision aid for personal use, not medical advice. A hazard listing says something can cause harm, not that it does at the amount in this product.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  muted: { color: colors.muted },
  center: { textAlign: 'center', marginTop: 16 },
  alert: { backgroundColor: '#FDECEA', color: colors.danger, padding: 10, borderRadius: 8, fontWeight: '600' },
  scores: { flexDirection: 'row', gap: 10 },
  card: { flex: 1, backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.line, padding: 14, alignItems: 'center', gap: 4 },
  greyed: { opacity: 0.6 },
  cardLabel: { color: colors.muted, fontWeight: '600' },
  score: { fontSize: 52, fontWeight: '800', lineHeight: 58 },
  band: { fontWeight: '700' },
  incomplete: { color: colors.danger, fontWeight: '700', fontSize: 13 },
  how: { color: colors.accent, fontSize: 13, marginTop: 4 },
  nova: { marginTop: 6, color: colors.text, borderWidth: 1, borderColor: colors.line, borderRadius: 6, paddingHorizontal: 6 },
  headline: { fontSize: 16, color: colors.text, fontWeight: '600' },
  body: { color: colors.text, lineHeight: 20 },
  bold: { fontWeight: '700' },
  small: { color: colors.muted, fontSize: 13 },
  note: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 10, gap: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1.5, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: colors.card },
  chipText: { color: colors.text },
  disclaimer: { color: colors.muted, fontSize: 12, marginTop: 8 },
});
