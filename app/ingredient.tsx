// Ingredient detail: the score for each route, how it was calculated (base, bonus, each penalty
// with its source and date), a plain summary, and what the evidence means.
import { useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { getPrefs, ingredientStore, setAvoid } from '../src/data/db';
import { activeRubric } from '../src/data/rubricStore';
import { bumpDataVersion, useDataVersion } from '../src/state/dataVersion';
import { scoreIngredient } from '../src/engine/scoreIngredient';
import type { IngredientScore, ScoreStep, UseType } from '../src/engine/types';
import { AboutView } from '../src/ui/AboutView';
import { ConfidenceMeter, scoreColor, SourceLink } from '../src/ui/bits';
import { Card, Notice, Pill, Screen, SectionTitle } from '../src/ui/kit';
import { useAbout } from '../src/ui/useAbout';
import { colors, displayName, radius, space, type } from '../src/ui/theme';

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
  const { about, loading: aboutLoading } = useAbout(ing as never);

  const scores = useMemo(() => {
    if (!ing) return {} as Record<UseType, IngredientScore>;
    const today = new Date().toISOString().slice(0, 10);
    return Object.fromEntries(ROUTES.map((r) => [r.use, scoreIngredient(ing, store, { useType: r.use, homeMarket: prefs.homeMarket, today }, rubric)])) as Record<UseType, IngredientScore>;
  }, [ing, store, prefs, rubric]);

  if (!ing) return <Screen><Text style={type.body}>Not in the database.</Text></Screen>;
  const cur = scores[route];
  const avoided = prefs.avoid.includes(ing.id);
  const markets = store.marketStatusFor(ing.id);
  // What the evidence level rests on (a review or listing, each with its source), built from public data.
  let basis: { text: string; url: string }[] = [];
  try { basis = ing.evidence_basis ? JSON.parse(ing.evidence_basis) : []; } catch { /* old entry */ }
  const ids = [ing.inci_name && `INCI ${ing.inci_name}`, ing.e_number, ing.cas_number && `CAS ${ing.cas_number}`].filter(Boolean).join(' · ');
  const relevantRoutes = ROUTES.filter((r) => ing.domains === 'both' || (ing.domains === 'food' ? r.use === 'ingested' : r.use !== 'ingested'));

  return (
    <Screen>
      <View style={{ gap: 4 }}>
        <Text style={type.title}>{displayName(ing.canonical_name)}</Text>
        {!!ids && <Text style={type.small}>{ids}</Text>}
        <Text style={type.small}>{ing.category} · {ing.status === 'curated' ? 'reviewed entry' : ing.origin === 'LLM' ? 'AI-assessed' : 'from public databases'}</Text>
      </View>
      <View style={{ flexDirection: 'row' }}>
        <Pill tone="danger" icon={avoided ? 'checkmark' : 'add'} selected={avoided} label={avoided ? 'On your avoid list' : 'Add to my avoid list'}
          onPress={() => { setAvoid(db, avoided ? prefs.avoid.filter((a) => a !== ing.id) : [...prefs.avoid, ing.id]); bumpDataVersion(); }} />
      </View>

      {ing.undisclosed_mixture ? (
        <Notice tone="info">{"A label term for an undisclosed mixture: the actual ingredients aren't listed, so it gets a fixed middle score with low confidence. It's shown as unknown, not as a problem."}</Notice>
      ) : (
        <View style={{ gap: space.sm }}>
          <SectionTitle>About</SectionTitle>
          <AboutView about={about} loading={aboutLoading} />
        </View>
      )}

      <View style={{ gap: space.sm }}>
        <SectionTitle>Score</SectionTitle>
        <View style={styles.routes}>
          {relevantRoutes.map((r) => (
            <Pressable key={r.use} onPress={() => setRoute(r.use)} style={[styles.routeCard, route === r.use && styles.routeOn]} accessibilityRole="tab" accessibilityState={{ selected: route === r.use }}>
              <Text style={[type.small, { textAlign: 'center' }]}>{r.label}</Text>
              <Text style={[styles.routeScore, { color: scoreColor(scores[r.use].score) }]}>{Math.round(scores[r.use].score)}</Text>
            </Pressable>
          ))}
        </View>
        <ConfidenceMeter value={cur.confidence} />
      </View>

      <View style={{ gap: space.sm }}>
        <SectionTitle>{`How the "${ROUTES.find((r) => r.use === route)!.label}" score was calculated`}</SectionTitle>
        <Card>
          {cur.steps.map((s, i) => {
            const t = stepText(s);
            return (
              <View key={i} style={[styles.step, s.counted === false && { opacity: 0.55 }]}>
                <View style={styles.stepHead}>
                  <Text style={[type.body, { flex: 1 }]}>{t.left}</Text>
                  <Text style={[type.body, { fontWeight: '700' }]}>{t.right}</Text>
                </View>
                <SourceLink url={s.source_url} asOf={s.as_of} />
              </View>
            );
          })}
          <View style={[styles.stepHead, styles.total]}>
            <Text style={[type.h, { flex: 1 }]}>Score (0 to 100, higher is better)</Text>
            <Text style={type.h}>{Math.round(cur.score)}</Text>
          </View>
          <Text style={type.small}>
            {`A flag only counts for the route it was found for. Within one health concern only the largest penalty counts; different concerns add up.${route === 'rinse-off' ? ' Rinse-off products halve skin penalties, except bans and allergens.' : ''} Rules: rubric ${rubric.version}.`}
          </Text>
        </Card>
      </View>

      {cur.concerns.length > 0 && (
        <View style={{ gap: space.sm }}>
          <SectionTitle>What the flags mean</SectionTitle>
          <Card>
            {cur.concerns.map((c, i) => (
              <View key={i} style={{ gap: 2 }}>
                <Text style={type.h}>{c.label}</Text>
                {c.meaning && <Text style={type.body}>{c.meaning}</Text>}
              </View>
            ))}
            <Text style={type.small}>{"Hazard is not risk. A listing says a substance can cause harm at some exposure, not that it does at the amount in this product. Labels rarely give amounts; position in the list is a rough stand-in."}</Text>
          </Card>
        </View>
      )}

      {markets.length > 0 && (
        <View style={{ gap: space.sm }}>
          <SectionTitle>Status by market</SectionTitle>
          <Card>
            {markets.map((m, i) => (
              <View key={i} style={styles.step}>
                <Text style={type.body}><Text style={{ fontWeight: '700' }}>{m.market}</Text> · {m.use === 'any' ? 'all uses' : m.use} · {m.status}{m.effective_date ? ` (from ${m.effective_date})` : ''}</Text>
                <Text style={type.small}>{m.reason}</Text>
                <SourceLink url={m.source_url} asOf={m.as_of} />
              </View>
            ))}
          </Card>
        </View>
      )}

      <View style={{ gap: space.sm }}>
        <SectionTitle>Evidence</SectionTitle>
        <Card>
          <Text style={type.body}>{EVIDENCE[ing.evidence_level]}</Text>
          {basis.map((b) => (
            <View key={b.text} style={styles.step}>
              <Text style={type.small}>• {b.text}</Text>
              <SourceLink url={b.url} />
            </View>
          ))}
          <Text style={type.body}>{HISTORY[ing.history_of_use]}</Text>
          {ing.status !== 'curated' && <Text style={type.small}>Unreviewed entries count at 80% confidence.</Text>}
        </Card>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  routes: { flexDirection: 'row', gap: space.sm },
  routeCard: { flex: 1, alignItems: 'center', padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  routeOn: { borderColor: colors.primary, borderWidth: 2 },
  routeScore: { fontSize: 28, fontWeight: '800' },
  step: { gap: 2, paddingVertical: 4 },
  stepHead: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  total: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: space.sm },
});
