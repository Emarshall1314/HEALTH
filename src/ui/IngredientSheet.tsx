// Quick look at one ingredient from the result screen: its score here, any concerns, and a short
// profile (what it is, where it comes from, how long it's been used, how it's made).
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { StyleSheet, Text, View } from 'react-native';

import { ingredientStore } from '../data/db';
import type { Ingredient, IngredientScore } from '../engine/types';
import { AboutView } from './AboutView';
import { scoreColor } from './bits';
import { Button } from './Button';
import { Ionicons, Sheet } from './kit';
import { colors, displayName, space, type } from './theme';
import { useAbout } from './useAbout';

export function IngredientSheet({ id, score, useType, onClose }: { id: string | null; score?: IngredientScore; useType: string; onClose: () => void }) {
  const db = useSQLiteContext();
  const ing = id ? (ingredientStore(db).getIngredient(id) as (Ingredient & { wikidata?: string | null }) | undefined) : undefined;
  const { about, loading } = useAbout(ing);
  if (!id || !ing) return null;

  return (
    <Sheet visible={!!id} onClose={onClose}>
      <View style={styles.head}>
        <View style={{ flex: 1 }}>
          <Text style={type.title}>{displayName(ing.canonical_name)}</Text>
          {!!ing.category && <Text style={type.small}>{ing.category}</Text>}
        </View>
        {score && (
          <View style={[styles.score, { borderColor: scoreColor(score.score) }]}>
            <Text style={[styles.scoreText, { color: scoreColor(score.score) }]}>{Math.round(score.score)}</Text>
          </View>
        )}
      </View>
      {score?.concerns.filter((c) => c.severity !== 'none').map((c) => (
        <View key={c.ruleId} style={styles.concern}>
          <Ionicons name="alert-circle" size={16} color={colors.warn} />
          <Text style={[type.body, { flex: 1 }]}>{c.label}</Text>
        </View>
      ))}
      <AboutView about={about} loading={loading} />
      <Button label="Full details and sources" kind="secondary" icon="list-outline" onPress={() => { onClose(); router.push({ pathname: '/ingredient', params: { id, use: useType } }); }} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  score: { width: 54, height: 54, borderRadius: 27, borderWidth: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  scoreText: { fontSize: 20, fontWeight: '800' },
  concern: { flexDirection: 'row', gap: space.sm, alignItems: 'center', backgroundColor: colors.warnSoft, padding: space.sm, borderRadius: 8 },
});
