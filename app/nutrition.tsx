// Nutrition panel: OCR read (or typed) into a fixed per-100 g form for you to check before it's used.
// Typed values can be per serving, in Calories and with sodium in mg (Canadian labels); they are converted here.
import { useMemo, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import type { FoodCategory } from '../src/engine/nutrition';
import { parseNutritionPanel, toPer100, type PanelField } from '../src/scan/nutritionPanel';
import { getDraft, updateDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { goToResult, retake, useConfirmDiscard, usePreviousRoute } from '../src/ui/nav';
import { Card, Input, Notice, Pill, Screen, SectionTitle, Segmented } from '../src/ui/kit';
import { colors, space, type } from '../src/ui/theme';

type Basis = '100' | 'serving';
type EnergyUnit = 'kcal' | 'kJ';
type SaltUnit = 'sodium' | 'salt';

const FIELDS: [PanelField, string][] = [
  ['energy_kj', 'Energy'], ['fat', 'Total fat'], ['saturated_fat', 'Saturated fat'], ['carbs', 'Carbohydrate'], ['fibre', 'Fibre'],
  ['sugars', 'Sugars'], ['protein', 'Protein'], ['salt', 'Salt'],
];
const CATEGORIES: [FoodCategory, string][] = [
  ['general', 'Most foods'], ['drink', 'Drink (incl. milk)'], ['water', 'Plain water'], ['cheese', 'Cheese'],
  ['fats', 'Oil, butter, nuts, seeds'], ['red_meat', 'Red meat'],
];
const REQUIRED: PanelField[] = ['energy_kj', 'sugars', 'saturated_fat', 'salt'];
const round = (n: number) => String(Math.round(n * 10) / 10);

export default function Nutrition() {
  const previous = usePreviousRoute();
  const draft = getDraft();
  const read = useMemo(() => (draft.nutritionOcr ? parseNutritionPanel(draft.nutritionOcr) : null), [draft.nutritionOcr]);
  const initial = draft.nutriments ?? undefined;
  // Values already per 100 g (from a photo or an earlier entry) are shown as such; a fresh typed entry starts in label units.
  const fresh = !read && !initial;
  const [basis, setBasis] = useState<Basis>(fresh ? 'serving' : '100');
  const [serving, setServing] = useState('');
  const [energyUnit, setEnergyUnit] = useState<EnergyUnit>(fresh ? 'kcal' : 'kJ');
  const [saltUnit, setSaltUnit] = useState<SaltUnit>(fresh ? 'sodium' : 'salt');
  const [values, setValues] = useState<Record<PanelField, string>>(() => {
    const v = {} as Record<PanelField, string>;
    for (const [f] of FIELDS) {
      const n = read?.per100[f] ?? (initial as Record<string, number | undefined> | undefined)?.[f];
      v[f] = n === undefined ? '' : round(n);
    }
    return v;
  });
  const [category, setCategory] = useState<FoodCategory>(draft.foodCategory ?? 'general');
  const [fvl, setFvl] = useState(String(draft.nutriments?.fvl_percent ?? 0));
  const [sweeteners, setSweeteners] = useState(!!draft.nutriments?.sweeteners);

  const [touched, setTouched] = useState(false);
  const leave = useConfirmDiscard(touched, 'What you typed');
  const num = (s: string) => Number(s.replace(',', '.'));
  const servingG = num(serving);
  const basisOk = basis === '100' || (serving !== '' && servingG > 0);
  const missing = REQUIRED.filter((f) => values[f] === '' || isNaN(num(values[f])));
  const complete = basisOk && missing.length === 0;

  /** Label value -> per 100 g in the engine's units. */
  const per100 = (f: PanelField): number | undefined => {
    if (values[f] === '' || isNaN(num(values[f]))) return undefined;
    return toPer100(f, num(values[f]), { ...(basis === 'serving' && { servingG }), energy: energyUnit, salt: saltUnit });
  };

  const save = () => {
    updateDraft({
      foodCategory: category,
      nutriments: {
        energy_kj: per100('energy_kj')!, sugars: per100('sugars')!, saturated_fat: per100('saturated_fat')!, salt: per100('salt')!,
        protein: per100('protein') ?? 0, ...(per100('fat') !== undefined && { fat: per100('fat') }), ...(per100('fibre') !== undefined && { fibre: per100('fibre') }),
        ...(per100('carbs') !== undefined && { carbs: per100('carbs') }),
        fvl_percent: num(fvl) || 0, sweeteners,
      },
      nutritionOcr: undefined,
    });
    leave();
    goToResult();
  };

  const unitFor = (f: PanelField) => (f === 'energy_kj' ? energyUnit : f === 'salt' ? (saltUnit === 'sodium' ? 'mg' : 'g') : 'g');
  const labelFor = (f: PanelField, label: string) => (f === 'salt' && saltUnit === 'sodium' ? 'Sodium' : f === 'energy_kj' && energyUnit === 'kcal' ? 'Calories' : label);
  const preview = basis === 'serving' && basisOk && per100('energy_kj') !== undefined ? `≈ ${Math.round(per100('energy_kj')! / 4.184)} kcal per 100 g` : null;

  return (
    <Screen>
      {read ? (
        <Notice tone="info">
          {`Read from your photo${read.basis && read.basis.amount !== 100 ? ` and converted from per ${read.basis.amount} ${read.basis.unit} to per 100` : ''}. Check every number against the label.`}
        </Notice>
      ) : (
        <Text style={type.small}>Copy the numbers from the label. Per serving is fine: they are converted to per 100 g.</Text>
      )}
      {read?.notes.map((n) => <Notice key={n} tone="warn">{n}</Notice>)}

      <SectionTitle>Values are</SectionTitle>
      <Card>
        <Segmented value={basis} onChange={setBasis} options={[{ value: 'serving', label: 'Per serving' }, { value: '100', label: 'Per 100 g / ml' }]} />
        {basis === 'serving' && (
          <View style={styles.row}>
            <Text style={[type.body, styles.field, !basisOk && styles.missing]}>Serving size *</Text>
            <Input style={styles.input} keyboardType="decimal-pad" value={serving} onChangeText={(t) => { setTouched(true); setServing(t); }} placeholder="e.g. 30" textAlign="right" />
            <Text style={styles.unit}>g / ml</Text>
          </View>
        )}
      </Card>

      <SectionTitle right={<View style={styles.units}><Pill label={energyUnit} icon="swap-horizontal" onPress={() => setEnergyUnit(energyUnit === 'kcal' ? 'kJ' : 'kcal')} /><Pill label={saltUnit === 'sodium' ? 'Sodium mg' : 'Salt g'} icon="swap-horizontal" onPress={() => setSaltUnit(saltUnit === 'sodium' ? 'salt' : 'sodium')} /></View>}>
        Nutrients
      </SectionTitle>
      <Card>
        {FIELDS.map(([f, label]) => (
          <View key={f} style={styles.row}>
            <Text style={[type.body, styles.field, REQUIRED.includes(f) && values[f] === '' && styles.missing]}>{labelFor(f, label)}{REQUIRED.includes(f) ? ' *' : ''}</Text>
            <Input style={styles.input} keyboardType="decimal-pad" value={values[f]} onChangeText={(t) => { setTouched(true); setValues((v) => ({ ...v, [f]: t })); }} placeholder="—" textAlign="right" />
            <Text style={styles.unit}>{unitFor(f)}</Text>
          </View>
        ))}
        <View style={styles.row}>
          <Text style={[type.body, styles.field]}>Fruit, veg & legumes</Text>
          <Input style={styles.input} keyboardType="decimal-pad" value={fvl} onChangeText={(t) => { setTouched(true); setFvl(t); }} textAlign="right" />
          <Text style={styles.unit}>%</Text>
        </View>
        {preview && <Text style={type.small}>{preview}</Text>}
      </Card>

      <SectionTitle>Which rules apply</SectionTitle>
      <View style={styles.cats}>
        {CATEGORIES.map(([c, label]) => <Pill key={c} label={label} selected={category === c} onPress={() => setCategory(c)} />)}
      </View>
      {category === 'drink' && (
        <Card>
          <View style={styles.row}>
            <Text style={[type.body, styles.field]}>Contains sweeteners</Text>
            <Switch value={sweeteners} onValueChange={setSweeteners} />
          </View>
        </Card>
      )}

      <Button label={complete ? 'Use these values' : !basisOk ? 'Enter the serving size' : `Fill in ${missing.map((f) => labelFor(f, FIELDS.find(([x]) => x === f)![1]).toLowerCase()).join(', ')}`} onPress={save} disabled={!complete} icon={complete ? 'checkmark' : undefined} />
      <Button label={previous === 'camera' ? 'Retake photo' : 'Photograph the table instead'} icon="camera-outline" kind="secondary" onPress={() => { leave(); retake('nutrition', previous); }} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  field: { flex: 1 },
  missing: { color: colors.danger },
  input: { width: 96, paddingVertical: 8 },
  unit: { width: 44, color: colors.muted },
  units: { flexDirection: 'row', gap: 6 },
  cats: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
