// Nutrition panel: OCR read into a fixed per-100 g form for you to check before it's used.
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import type { FoodCategory } from '../src/engine/nutrition';
import { parseNutritionPanel, type PanelField } from '../src/scan/nutritionPanel';
import { getDraft, updateDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { colors } from '../src/ui/theme';

const FIELDS: [PanelField, string, string][] = [
  ['energy_kj', 'Energy', 'kJ'], ['carbs', 'Carbohydrate', 'g'], ['sugars', 'Sugars', 'g'], ['saturated_fat', 'Saturated fat', 'g'], ['fat', 'Total fat', 'g'],
  ['salt', 'Salt', 'g'], ['protein', 'Protein', 'g'], ['fibre', 'Fibre', 'g'],
];
const CATEGORIES: [FoodCategory, string][] = [
  ['general', 'Most foods'], ['drink', 'Drink (incl. milk)'], ['water', 'Plain water'], ['cheese', 'Cheese'],
  ['fats', 'Oil, butter, nuts, seeds'], ['red_meat', 'Red meat'],
];
const REQUIRED: PanelField[] = ['energy_kj', 'sugars', 'saturated_fat', 'salt'];

export default function Nutrition() {
  const draft = getDraft();
  const read = useMemo(() => (draft.nutritionOcr ? parseNutritionPanel(draft.nutritionOcr) : null), [draft.nutritionOcr]);
  const initial = draft.nutriments ?? undefined;
  const [values, setValues] = useState<Record<PanelField, string>>(() => {
    const v = {} as Record<PanelField, string>;
    for (const [f] of FIELDS) {
      const n = read?.per100[f] ?? (initial as Record<string, number | undefined> | undefined)?.[f];
      v[f] = n === undefined ? '' : String(Math.round(n * 10) / 10);
    }
    return v;
  });
  const [category, setCategory] = useState<FoodCategory>(draft.foodCategory ?? 'general');
  const [fvl, setFvl] = useState(String(draft.nutriments?.fvl_percent ?? 0));
  const [sweeteners, setSweeteners] = useState(!!draft.nutriments?.sweeteners);

  const num = (s: string) => Number(s.replace(',', '.'));
  const complete = REQUIRED.every((f) => values[f] !== '' && !isNaN(num(values[f])));

  const save = () => {
    const get = (f: PanelField) => (values[f] === '' ? undefined : num(values[f]));
    updateDraft({
      foodCategory: category,
      nutriments: {
        energy_kj: get('energy_kj')!, sugars: get('sugars')!, saturated_fat: get('saturated_fat')!, salt: get('salt')!,
        protein: get('protein') ?? 0, ...(get('fat') !== undefined && { fat: get('fat') }), ...(get('fibre') !== undefined && { fibre: get('fibre') }),
        ...(get('carbs') !== undefined && { carbs: get('carbs') }),
        fvl_percent: num(fvl) || 0, sweeteners,
      },
      nutritionOcr: undefined,
    });
    router.replace('/result');
  };

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.label}>
        {read ? `Read from your photo${read.basis ? ` (label gives values per ${read.basis.amount} ${read.basis.unit}, converted to per 100)` : ''}. Check every number.` : 'Enter the values per 100 g (or 100 ml).'}
      </Text>
      {read?.notes.map((n) => <Text key={n} style={styles.note}>{n}</Text>)}
      {FIELDS.map(([f, label, unit]) => (
        <View key={f} style={styles.row}>
          <Text style={[styles.field, REQUIRED.includes(f) && values[f] === '' && styles.missing]}>{label}{REQUIRED.includes(f) ? ' *' : ''}</Text>
          <TextInput style={styles.input} keyboardType="decimal-pad" value={values[f]} onChangeText={(t) => setValues((v) => ({ ...v, [f]: t }))} placeholder="—" />
          <Text style={styles.unit}>{unit}</Text>
        </View>
      ))}
      <View style={styles.row}>
        <Text style={styles.field}>Fruit, veg & legumes</Text>
        <TextInput style={styles.input} keyboardType="decimal-pad" value={fvl} onChangeText={setFvl} />
        <Text style={styles.unit}>%</Text>
      </View>
      <Text style={styles.label}>Which rules apply?</Text>
      <View style={styles.cats}>
        {CATEGORIES.map(([c, label]) => (
          <Pressable key={c} onPress={() => setCategory(c)} style={[styles.cat, category === c && styles.catOn]}>
            <Text style={[styles.catText, category === c && styles.catTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {category === 'drink' && (
        <View style={styles.row}>
          <Text style={styles.field}>Contains sweeteners</Text>
          <Switch value={sweeteners} onValueChange={setSweeteners} />
        </View>
      )}
      <Button label={complete ? 'Use these values' : 'Fill in the starred values'} onPress={save} disabled={!complete} />
      <Button label="Retake photo" kind="secondary" onPress={() => router.replace({ pathname: '/', params: { mode: 'nutrition' } })} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 10, paddingBottom: 40 },
  label: { color: colors.muted },
  note: { color: colors.band.caution },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  field: { flex: 1, fontSize: 16, color: colors.text },
  missing: { color: colors.danger },
  input: { width: 100, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 8, fontSize: 16, textAlign: 'right' },
  unit: { width: 28, color: colors.muted },
  cats: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  cat: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  catOn: { borderColor: colors.accent, borderWidth: 2 },
  catText: { color: colors.text },
  catTextOn: { fontWeight: '600' },
});
