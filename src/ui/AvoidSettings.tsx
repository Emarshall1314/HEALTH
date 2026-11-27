// "Always alert me": sensitivities, groups, words, and single ingredients. Shown on every result, whatever the score.
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { getPrefs, ingredientStore, setAvoid, setSensitivities } from '../data/db';
import { AVOID_TAGS, SENSITIVITIES } from '../engine/personal';
import { bumpDataVersion } from '../state/dataVersion';
import { Section } from './bits';
import { colors } from './theme';

export function AvoidSettings() {
  const db = useSQLiteContext();
  const [prefs, setPrefs] = useState(() => getPrefs(db));
  const [word, setWord] = useState('');
  const store = ingredientStore(db);

  const save = (avoid: string[], sens = prefs.sensitivities) => {
    setAvoid(db, avoid);
    setSensitivities(db, sens);
    setPrefs(getPrefs(db));
    bumpDataVersion();
  };
  const toggle = (id: string) => save(prefs.avoid.includes(id) ? prefs.avoid.filter((a) => a !== id) : [...prefs.avoid, id]);
  const toggleSens = (id: string) => save(prefs.avoid, prefs.sensitivities.includes(id) ? prefs.sensitivities.filter((s) => s !== id) : [...prefs.sensitivities, id]);

  const words = prefs.avoid.filter((a) => a.startsWith('text:'));
  const ingredients = prefs.avoid.filter((a) => !a.startsWith('text:') && !a.startsWith('tag:'));

  return (
    <Section title="Always alert me">
      <Text style={styles.small}>These show a warning on every result that contains them, whatever the score.</Text>
      <Text style={styles.label}>Sensitivities</Text>
      <View style={styles.chips}>
        {SENSITIVITIES.map((s) => <Chip key={s.id} label={s.label} on={prefs.sensitivities.includes(s.id)} onPress={() => toggleSens(s.id)} />)}
      </View>
      <Text style={styles.label}>Groups</Text>
      <View style={styles.chips}>
        {AVOID_TAGS.map((t) => <Chip key={t.id} label={t.label} on={prefs.avoid.includes(t.id)} onPress={() => toggle(t.id)} />)}
      </View>
      <Text style={styles.label}>Words (checked against the label text, e.g. an allergen)</Text>
      <View style={styles.row}>
        <TextInput style={styles.input} value={word} onChangeText={setWord} placeholder="e.g. peanut" placeholderTextColor={colors.muted} autoCapitalize="none" />
        <Pressable style={styles.add} onPress={() => { const w = word.trim().toLowerCase(); if (w) { toggle(`text:${w}`); setWord(''); } }}>
          <Text style={styles.addText}>Add</Text>
        </Pressable>
      </View>
      <View style={styles.chips}>
        {words.map((w) => <Chip key={w} label={`${w.slice(5)}  ✕`} on onPress={() => toggle(w)} />)}
      </View>
      {ingredients.length > 0 && (
        <>
          <Text style={styles.label}>{"Ingredients (add more from any ingredient's page)"}</Text>
          <View style={styles.chips}>
            {ingredients.map((id) => <Chip key={id} label={`${store.getIngredient(id)?.canonical_name ?? id}  ✕`} on onPress={() => toggle(id)} />)}
          </View>
        </>
      )}
    </Section>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, on && styles.chipOn]} accessibilityRole="switch" accessibilityState={{ checked: on }}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  label: { color: colors.muted, marginTop: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  chipOn: { borderColor: colors.danger, backgroundColor: '#FDECEA' },
  chipText: { color: colors.text, fontSize: 14 },
  chipTextOn: { color: colors.danger, fontWeight: '600' },
  row: { flexDirection: 'row', gap: 8 },
  input: { flex: 1, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 10, fontSize: 16, color: colors.text },
  add: { backgroundColor: colors.accent, borderRadius: 8, paddingHorizontal: 16, justifyContent: 'center' },
  addText: { color: '#fff', fontWeight: '600' },
});
