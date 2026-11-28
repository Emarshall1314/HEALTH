// "Always alert me": sensitivities, groups, words, and single ingredients. Shown on every result, whatever the score.
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { getPrefs, ingredientStore, setAvoid, setSensitivities } from '../data/db';
import { AVOID_TAGS, SENSITIVITIES } from '../engine/personal';
import { bumpDataVersion } from '../state/dataVersion';
import { Card, Pill, SectionTitle } from './kit';
import { colors, radius, space, type } from './theme';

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
    <View style={{ gap: space.sm }}>
      <SectionTitle>Always alert me</SectionTitle>
      <Card>
        <Text style={type.small}>A warning shows on every result that contains these, whatever the score.</Text>
        <Text style={styles.label}>Sensitivities</Text>
        <View style={styles.chips}>
          {SENSITIVITIES.map((s) => <Pill key={s.id} tone="danger" label={s.label} selected={prefs.sensitivities.includes(s.id)} onPress={() => toggleSens(s.id)} />)}
        </View>
        <Text style={styles.label}>Groups</Text>
        <View style={styles.chips}>
          {AVOID_TAGS.map((t) => <Pill key={t.id} tone="danger" label={t.label} selected={prefs.avoid.includes(t.id)} onPress={() => toggle(t.id)} />)}
        </View>
        <Text style={styles.label}>Words, e.g. an allergen (checked against the label text)</Text>
        <View style={styles.row}>
          <TextInput style={styles.input} value={word} onChangeText={setWord} placeholder="e.g. peanut" placeholderTextColor={colors.faint} autoCapitalize="none" />
          <Pressable style={styles.add} onPress={() => { const w = word.trim().toLowerCase(); if (w) { toggle(`text:${w}`); setWord(''); } }}>
            <Text style={styles.addText}>Add</Text>
          </Pressable>
        </View>
        <View style={styles.chips}>
          {words.map((w) => <Pill key={w} tone="danger" selected icon="close" label={w.slice(5)} onPress={() => toggle(w)} />)}
        </View>
        {ingredients.length > 0 && (
          <>
            <Text style={styles.label}>{"Ingredients (add more from any ingredient's page)"}</Text>
            <View style={styles.chips}>
              {ingredients.map((id) => <Pill key={id} tone="danger" selected icon="close" label={store.getIngredient(id)?.canonical_name ?? id} onPress={() => toggle(id)} />)}
            </View>
          </>
        )}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...type.small, fontWeight: '600', color: colors.text, marginTop: space.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  row: { flexDirection: 'row', gap: space.sm },
  input: { flex: 1, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, padding: 10, fontSize: 16, color: colors.text },
  add: { backgroundColor: colors.primary, borderRadius: radius.sm, paddingHorizontal: 16, justifyContent: 'center' },
  addText: { color: '#fff', fontWeight: '600' },
});
