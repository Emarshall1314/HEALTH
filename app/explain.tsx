// How a score was calculated: every step, from the engine's own numbers.
import { useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { explainNutrition, explainProduct } from '../src/engine/explain';
import { colors } from '../src/ui/theme';
import { useAnalysis } from '../src/ui/useAnalysis';

export default function Explain() {
  const { kind } = useLocalSearchParams<{ kind: 'ingredients' | 'nutrition' }>();
  const { analysis, rubric } = useAnalysis();
  const lines = kind === 'nutrition' && analysis.nutrition ? explainNutrition(analysis.nutrition, rubric) : explainProduct(analysis.ingredients, rubric);
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text style={styles.title}>{kind === 'nutrition' ? 'Nutrition score' : 'Ingredient score'}</Text>
      {lines.map((l) => (
        <View key={l.label} style={styles.row}>
          <View style={styles.head}>
            <Text style={styles.label}>{l.label}</Text>
            <Text style={styles.value}>{l.value}</Text>
          </View>
          {l.detail && <Text style={styles.detail}>{l.detail}</Text>}
        </View>
      ))}
      {kind !== 'nutrition' && <Text style={styles.detail}>Tap any ingredient on the result screen to see its own score, every rule applied, and the source for each flag.</Text>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 10, paddingBottom: 40 },
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  row: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 12, gap: 4 },
  head: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  label: { fontWeight: '600', color: colors.text },
  value: { fontWeight: '700', color: colors.text, flexShrink: 1, textAlign: 'right' },
  detail: { color: colors.muted, lineHeight: 19 },
});
