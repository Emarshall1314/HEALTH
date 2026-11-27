// Ingredient detail: the score for each route, how it was calculated (base, bonus, each penalty
// with its source and date), a plain summary, and what the evidence means.
import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { getPrefs, ingredientStore, setAvoid } from '../src/data/db';
import { activeRubric } from '../src/data/rubricStore';
import { bumpDataVersion, useDataVersion } from '../src/state/dataVersion';
import { scoreIngredient } from '../src/engine/scoreIngredient';
import type { IngredientScore, ScoreStep, UseType } from '../src/engine/types';
import { ConfidenceMeter, scoreColor, Section, SourceLink } from '../src/ui/bits';
import { colors } from '../src/ui/theme';

const EVIDENCE: Record<string, string> = {
  robust: 'Robust: many studies and regulatory reviews.',
  moderate: 'Moderate: some studies or a regulatory review.',
  limited: 'Limited: few studies.',
  none: 'None: no real safety data found yet. Shown as unknown, never as safe.',
};
const HISTORY: Record<string, string> = {
  traditional: 'Traditional: eaten or used for centuries.',
  long_commercial: 'Long commercial use: decades of approved use.',
  novel: 'Novel or little studied: starts lower and with low confidence.',
};
const ROUTES: { use: UseType; label: string }[] = [
  { use: 'ingested', label: 'Eaten' },
  { use: 'leave-on', label: 'On skin (leave-on)' },
  { use: 'rinse-off', label: 'On skin (rinse-off)' },
];

function stepText(s: ScoreStep): { left: string; right: string } {
  switch (s.kind) {
    case 'base': return { left: s.reason, right: `${s.value}` };
    case 'bonus': return { left: s.reason, right: `+${s.value}` };
    case 'fixed': return { left: s.reason, right: `${s.value}` };
    case 'cap': return { left: s.reason, right: `max ${s.value}` };
    default: return { left: `${s.reason}${s.counted === false ? ' (not counted: a bigger penalty for the same health concern already applies)' : ''}`, right: `${s.value}` };
  }
}

export default function IngredientDetail() {
  const { id, use } = useLocalSearchParams<{ id: string; use?: UseType }>();
  const db = useSQLiteContext();
  const dataVersion = useDataVersion();
  const store = useMemo(() => ingredientStore(db), [db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const prefs = useMemo(() => getPrefs(db), [db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const rubric = useMemo(() => activeRubric(db), [db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const ing = store.getIngredient(id);
  const [route, setRoute] = useState<UseType>(use ?? (ing?.domains === 'food' ? 'ingested' : 'leave-on'));

  const scores = useMemo(() => {
    if (!ing) return {} as Record<UseType, IngredientScore>;
    const today = new Date().toISOString().slice(0, 10);
    return Object.fromEntries(ROUTES.map((r) => [r.use, scoreIngredient(ing, store, { useType: r.use, homeMarket: prefs.homeMarket, today }, rubric)])) as Record<UseType, IngredientScore>;
  }, [ing, store, prefs, rubric]);

  if (!ing) return <View style={styles.page}><Text style={styles.muted}>Not in the database.</Text></View>;
  const cur = scores[route];
  const avoided = prefs.avoid.includes(ing.id);
  const markets = store.marketStatusFor(ing.id);
  const ids = [ing.inci_name && `INCI ${ing.inci_name}`, ing.e_number, ing.cas_number && `CAS ${ing.cas_number}`].filter(Boolean).join(' · ');
  const relevantRoutes = ROUTES.filter((r) => ing.domains === 'both' || (ing.domains === 'food' ? r.use === 'ingested' : r.use !== 'ingested'));

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{ing.canonical_name}</Text>
      {!!ids && <Text style={styles.muted}>{ids}</Text>}
      <Text style={styles.muted}>{ing.category}</Text>
      <Pressable
        onPress={() => { setAvoid(db, avoided ? prefs.avoid.filter((a) => a !== ing.id) : [...prefs.avoid, ing.id]); bumpDataVersion(); }}
        style={[styles.avoidBtn, avoided && styles.avoidOn]} accessibilityRole="switch" accessibilityState={{ checked: avoided }}
      >
        <Text style={[styles.avoidText, avoided && styles.avoidTextOn]}>{avoided ? '✓ On your avoid list (tap to remove)' : 'Add to my avoid list'}</Text>
      </Pressable>
      <Text style={[styles.badge, ing.origin === 'LLM' && styles.badgeAi]}>
        {ing.status === 'curated' ? 'Reviewed entry' : ing.origin === 'LLM' ? 'AI-assessed, unreviewed' : 'Unreviewed entry (from public databases)'}
      </Text>

      {ing.undisclosed_mixture ? (
        <Text style={styles.body}>
          This is a label term for an undisclosed mixture: {"the actual ingredients aren't listed, so it gets a fixed middle score with low confidence. It's shown as unknown, not as a problem."}
        </Text>
      ) : (
        <Text style={styles.body}>{ing.summary ?? 'No plain-language summary yet.'}</Text>
      )}

      <View style={styles.routes}>
        {relevantRoutes.map((r) => (
          <Pressable key={r.use} onPress={() => setRoute(r.use)} style={[styles.routeCard, route === r.use && styles.routeOn]} accessibilityRole="tab" accessibilityState={{ selected: route === r.use }}>
            <Text style={styles.routeLabel}>{r.label}</Text>
            <Text style={[styles.routeScore, { color: scoreColor(scores[r.use].score) }]}>{Math.round(scores[r.use].score)}</Text>
          </Pressable>
        ))}
      </View>
      <ConfidenceMeter value={cur.confidence} />

      <Section title={`How the "${ROUTES.find((r) => r.use === route)!.label}" score was calculated`}>
        {cur.steps.map((s, i) => {
          const t = stepText(s);
          return (
            <View key={i} style={[styles.step, s.counted === false && styles.notCounted]}>
              <View style={styles.stepHead}>
                <Text style={styles.stepLeft}>{t.left}</Text>
                <Text style={styles.stepRight}>{t.right}</Text>
              </View>
              <SourceLink url={s.source_url} asOf={s.as_of} />
            </View>
          );
        })}
        <View style={styles.stepHead}>
          <Text style={[styles.stepLeft, styles.bold]}>Score (0 to 100, higher is better)</Text>
          <Text style={[styles.stepRight, styles.bold]}>{Math.round(cur.score)}</Text>
        </View>
        <Text style={styles.small}>
          A flag only counts for the route it was found for. Within one health concern only the largest penalty counts; different concerns add up.
          {route === 'rinse-off' ? ' Rinse-off products halve skin penalties, except bans and allergens.' : ''} Rules: rubric {rubric.version}.
        </Text>
      </Section>

      {cur.concerns.length > 0 && (
        <Section title="What the flags mean">
          {cur.concerns.map((c, i) => (
            <View key={i} style={styles.step}>
              <Text style={styles.bold}>{c.label}</Text>
              {c.meaning && <Text style={styles.body}>{c.meaning}</Text>}
            </View>
          ))}
          <Text style={styles.small}>
            Hazard is not risk. A listing says a substance can cause harm at some exposure. {"It doesn't say it does at the amount in this product."} Labels rarely give amounts; position in the list is a rough stand-in.
          </Text>
        </Section>
      )}

      {markets.length > 0 && (
        <Section title="Status by market">
          {markets.map((m, i) => (
            <View key={i} style={styles.step}>
              <Text style={styles.body}>
                <Text style={styles.bold}>{m.market}</Text> · {m.use === 'any' ? 'all uses' : m.use} · {m.status}{m.effective_date ? ` (from ${m.effective_date})` : ''}
              </Text>
              <Text style={styles.small}>{m.reason}</Text>
              <SourceLink url={m.source_url} asOf={m.as_of} />
            </View>
          ))}
        </Section>
      )}

      <Section title="Evidence">
        <Text style={styles.body}>{EVIDENCE[ing.evidence_level]}</Text>
        <Text style={styles.body}>{HISTORY[ing.history_of_use]}</Text>
        {ing.status !== 'curated' && <Text style={styles.small}>Unreviewed entries count at 80% confidence.</Text>}
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: '700', color: colors.text },
  muted: { color: colors.muted },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  body: { color: colors.text, lineHeight: 21 },
  bold: { fontWeight: '700', color: colors.text },
  avoidBtn: { alignSelf: 'flex-start', borderWidth: 1, borderColor: colors.line, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: colors.card },
  avoidOn: { borderColor: colors.danger, backgroundColor: '#FDECEA' },
  avoidText: { color: colors.text },
  avoidTextOn: { color: colors.danger, fontWeight: '700' },
  badge: { alignSelf: 'flex-start', backgroundColor: colors.line, color: colors.text, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, fontSize: 12, overflow: 'hidden' },
  badgeAi: { backgroundColor: '#EDE7F6' },
  routes: { flexDirection: 'row', gap: 8 },
  routeCard: { flex: 1, alignItems: 'center', padding: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  routeOn: { borderColor: colors.accent, borderWidth: 2 },
  routeLabel: { color: colors.muted, fontSize: 12, textAlign: 'center' },
  routeScore: { fontSize: 28, fontWeight: '800' },
  step: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 10, gap: 4 },
  notCounted: { opacity: 0.6 },
  stepHead: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  stepLeft: { flex: 1, color: colors.text },
  stepRight: { fontWeight: '700', color: colors.text },
});
