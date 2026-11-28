// How a score was calculated: every step, from the engine's own numbers.
import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { explainNutrition, explainProduct } from '../src/engine/explain';
import { Card, Screen } from '../src/ui/kit';
import { space, type } from '../src/ui/theme';
import { useAnalysis } from '../src/ui/useAnalysis';

export default function Explain() {
  const { kind } = useLocalSearchParams<{ kind: 'ingredients' | 'nutrition' }>();
  const { analysis, rubric } = useAnalysis();
  const lines = kind === 'nutrition' && analysis.nutrition ? explainNutrition(analysis.nutrition, rubric) : explainProduct(analysis.ingredients, rubric);
  return (
    <Screen>
      <Text style={type.title}>{kind === 'nutrition' ? 'Nutrition score' : 'Ingredient score'}</Text>
      {lines.map((l) => (
        <Card key={l.label}>
          <View style={styles.head}>
            <Text style={type.h}>{l.label}</Text>
            <Text style={[type.h, styles.value]}>{l.value}</Text>
          </View>
          {l.detail && <Text style={type.small}>{l.detail}</Text>}
        </Card>
      ))}
      {kind !== 'nutrition' && <Text style={type.small}>Tap any ingredient on the result screen for its own score, every rule applied, and the source for each flag.</Text>}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
  value: { flexShrink: 1, textAlign: 'right' },
});
