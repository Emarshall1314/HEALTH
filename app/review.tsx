// Review: the recognized (or typed) text in an editable field. Words that matched nothing are
// underlined, near-misses offer a one-tap fix, and you choose the product type once.
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { ingredientStore } from '../src/data/db';
import { match } from '../src/engine/match';
import { parse } from '../src/engine/parse';
import type { MatchResult, UseType } from '../src/engine/types';
import { getDraft, updateDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { colors, useLabel } from '../src/ui/theme';

const HEADER = /(ingredients?|ingr[eé]dients|ingredientes|ingredienti|zutaten|inci)\s*:/gi;

/** Labels in several languages repeat the header; offer each section. */
function sections(text: string): string[] {
  const starts = [...text.matchAll(HEADER)].map((m) => m.index!);
  if (starts.length < 2) return [];
  return starts.map((s, i) => text.slice(s, starts[i + 1] ?? text.length).trim());
}

function leaves(ms: MatchResult[]): MatchResult[] {
  return ms.flatMap((m) => (m.children.length && (m.children.some((c) => c.ingredient) || !m.ingredient) ? leaves(m.children) : [m]));
}

export default function Review() {
  const db = useSQLiteContext();
  const store = useMemo(() => ingredientStore(db), [db]);
  const draft = getDraft();
  const [text, setText] = useState(draft.text);
  const [useType, setUseType] = useState<UseType | null>(draft.useType);

  const preview = useMemo(() => leaves(match(parse(text).items, store)), [text, store]);
  const secs = useMemo(() => sections(text), [text]);
  const unknown = preview.filter((m) => !m.ingredient).length;

  const fix = (m: MatchResult) => {
    if (!m.uncertain) return;
    // Replace the misread word with the name it most likely is.
    const re = new RegExp(m.item.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    setText((t) => t.replace(re, m.uncertain!.candidate.canonical_name));
  };

  const go = () => {
    if (!useType) return;
    updateDraft({ text, useType });
    router.replace('/result');
  };

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {draft.name && <Text style={styles.title}>{draft.name}</Text>}
      <Text style={styles.label}>Ingredients {draft.method === 'label photo' ? '(read from your photo, fix anything wrong)' : ''}</Text>
      <TextInput
        style={styles.input} multiline value={text} onChangeText={setText} autoCorrect={false} autoCapitalize="none"
        placeholder="Paste or type the ingredient list, e.g. Water, Glycerin, Fragrance…" placeholderTextColor={colors.muted}
      />

      {secs.length > 0 && (
        <View style={styles.block}>
          <Text style={styles.label}>This label has several languages. Use one:</Text>
          {secs.map((s, i) => (
            <Pressable key={i} style={styles.section} onPress={() => setText(s)}>
              <Text numberOfLines={2} style={styles.sectionText}>{s}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {preview.length > 0 && (
        <View style={styles.block}>
          <Text style={styles.label}>
            {preview.length - unknown} of {preview.length} recognised{unknown ? '. Underlined ones are not; check their spelling.' : ''}
          </Text>
          <View style={styles.chips}>
            {preview.map((m, i) => {
              const kind = m.ingredient ? (m.method === 'variant' || m.method === 'fuzzy' ? 'approx' : 'ok') : m.uncertain ? 'maybe' : 'unknown';
              return (
                <Pressable key={i} onPress={() => fix(m)} disabled={kind !== 'maybe'} style={[styles.chip, styles[kind]]}>
                  <Text style={[styles.chipText, kind === 'unknown' && styles.unknownText]}>
                    {m.item.name}
                    {kind === 'approx' && m.matchedAs ? `  → ${m.matchedAs}` : ''}
                    {kind === 'maybe' ? `  → ${m.uncertain!.candidate.canonical_name}? tap to fix` : ''}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      <View style={styles.block}>
        <Text style={styles.label}>What kind of product is it?</Text>
        {(['ingested', 'leave-on', 'rinse-off'] as UseType[]).map((u) => (
          <Pressable key={u} onPress={() => setUseType(u)} style={[styles.option, useType === u && styles.optionOn]} accessibilityRole="radio" accessibilityState={{ selected: useType === u }}>
            <Text style={[styles.optionText, useType === u && styles.optionTextOn]}>{useLabel[u]}</Text>
          </Pressable>
        ))}
      </View>

      <Button label={useType ? 'Score it' : 'Choose a product type first'} onPress={go} disabled={!useType || !text.trim()} />
      {draft.method === 'label photo' && <Button label="Retake photo" kind="secondary" onPress={() => router.replace({ pathname: '/', params: { mode: 'label', keep: '1' } })} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  label: { color: colors.muted, fontSize: 14 },
  input: { minHeight: 140, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 12, fontSize: 16, color: colors.text, textAlignVertical: 'top' },
  block: { gap: 8 },
  section: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 10 },
  sectionText: { color: colors.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, borderWidth: 1 },
  chipText: { color: colors.text, fontSize: 14 },
  ok: { borderColor: colors.line, backgroundColor: colors.card },
  approx: { borderColor: colors.accent, borderStyle: 'dashed', backgroundColor: colors.card },
  maybe: { borderColor: colors.band.caution, backgroundColor: '#FFF6E5' },
  unknown: { borderColor: colors.danger, backgroundColor: '#FDECEA' },
  unknownText: { textDecorationLine: 'underline', textDecorationColor: colors.danger },
  option: { padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  optionOn: { borderColor: colors.accent, borderWidth: 2 },
  optionText: { color: colors.text, fontSize: 16 },
  optionTextOn: { fontWeight: '600' },
});
