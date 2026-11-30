// Check the ingredient text before scoring. Recognised names are confirmed, auto-corrected ones show
// what they were matched as, and near-misses offer a one-tap fix that the app remembers.
import { useSQLiteContext } from 'expo-sqlite';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { addLearnedSynonym, ingredientStore } from '../src/data/db';
import { match } from '../src/engine/match';
import { normalizeName } from '../src/engine/normalize';
import { parse } from '../src/engine/parse';
import type { MatchResult, UseType } from '../src/engine/types';
import { bumpDataVersion, useDataVersion } from '../src/state/dataVersion';
import { getDraft, updateDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { languageSections } from '../src/engine/headings';
import { backupReaders, readWithBackups } from '../src/scan/backup';
import { labelReadingScore, pickReading } from '../src/scan/reread';
import { addLabelPhoto, goToResult, retake, useConfirmDiscard, usePreviousRoute } from '../src/ui/nav';
import { Card, Ionicons, Notice, Pill, Screen, SectionTitle, Segmented } from '../src/ui/kit';
import { colors, displayName, radius, space, type } from '../src/ui/theme';


function leaves(ms: MatchResult[]): MatchResult[] {
  return ms.flatMap((m) => (m.children.length && (m.children.some((c) => c.ingredient) || !m.ingredient) ? leaves(m.children) : [m]));
}

/** The text you typed, a moment after you stop typing (so long lists stay responsive). */
function useSettled<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

export default function Review() {
  const db = useSQLiteContext();
  const dataVersion = useDataVersion();
  const store = useMemo(() => ingredientStore(db), [db, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const draft = getDraft();
  const previous = usePreviousRoute();
  const [text, setText] = useState(draft.text);
  // A photo joined on the crop screen rewrote the text: show it.
  const seenRev = useRef(draft.textRev ?? 0);
  useFocusEffect(useCallback(() => {
    const d = getDraft();
    if ((d.textRev ?? 0) !== seenRev.current) { seenRev.current = d.textRev ?? 0; setText(d.text); }
  }, []));
  const addPhoto = () => { updateDraft({ text, useType }); addLabelPhoto(); };
  // Backup readers (Google Cloud Vision, your AI): who read this text, and a button to have the box read again.
  const [readBy, setReadBy] = useState(draft.readBy ?? 'phone');
  const [backups, setBackups] = useState<{ google: boolean; ai: boolean }>({ google: false, ai: false });
  const [rereading, setRereading] = useState('');
  useEffect(() => {
    let alive = true;
    if (draft.cropUri) backupReaders(db).then((b) => { if (alive) setBackups({ google: !!b.google, ai: !!b.ai }); }).catch(() => {});
    return () => { alive = false; };
  }, [db, draft.cropUri]);
  const readAgain = async () => {
    if (!draft.cropUri) return;
    setRereading('Reading…');
    const rs = await readWithBackups(db, draft.cropUri, 'label');
    const best = pickReading(rs.map((r) => r.text), (t) => labelReadingScore(t, (n) => !!store.findExact(normalizeName(n))));
    if (best.index < 0) { setRereading(`Couldn't read it: ${rs.map((r) => r.error).filter(Boolean).join('; ') || 'no text found'}`); return; }
    setText(best.text);
    setReadBy(rs[best.index].by);
    updateDraft({ text: best.text, readBy: rs[best.index].by });
    setRereading('');
  };
  const backupName = backups.google ? 'Google' : 'your AI';
  const [useType, setUseType] = useState<UseType | null>(draft.useType);
  const settled = useSettled(text);
  const leave = useConfirmDiscard(text.trim() !== '' && (text !== draft.text || useType !== draft.useType), 'The ingredient list');

  const preview = useMemo(() => leaves(match(parse(settled).items, store)), [settled, store]);
  const secs = useMemo(() => languageSections(settled), [settled]);
  const unknown = preview.filter((m) => !m.ingredient).length;

  const fix = (m: MatchResult) => {
    if (!m.uncertain) return;
    addLearnedSynonym(db, m.item.name, m.uncertain.candidate.id); // next time this spelling just matches
    bumpDataVersion();
    const re = new RegExp(m.item.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    setText((t) => t.replace(re, displayName(m.uncertain!.candidate.canonical_name)));
  };

  const go = () => {
    if (!useType) return;
    updateDraft({ text, useType });
    leave(goToResult);
  };

  return (
    <Screen>
      {draft.name && <Text style={type.title}>{displayName(draft.name)}</Text>}

      <View style={{ gap: space.sm }}>
        <SectionTitle>{draft.method === 'label photo' ? ((draft.photos ?? 1) > 1 ? `Read from your ${draft.photos} photos` : 'Read from your photo') : 'Ingredients'}</SectionTitle>
        <TextInput
          style={styles.input} multiline value={text} onChangeText={setText} autoCorrect={false} autoCapitalize="none"
          placeholder="Paste or type the ingredient list, e.g. Water, Glycerin, Fragrance…" placeholderTextColor={colors.faint}
        />
        {draft.method === 'label photo' && draft.lastJoin && (
          <Notice tone="info" icon="images-outline">
            {`Joined your photos: ${draft.lastJoin.added} ingredient${draft.lastJoin.added === 1 ? '' : 's'} added from the new one, ${draft.lastJoin.improved} completed. Check the list.`}
          </Notice>
        )}
        {draft.method === 'label photo' && readBy !== 'phone' && (
          <Notice tone="info" icon="eye-outline">
            {readBy === 'google' ? "Read by Google Cloud Vision (the phone's own reading was poor)." : "Read by your AI (the phone's own reading was poor). AI can misread too: check it against the label."}
          </Notice>
        )}
        {draft.method === 'label photo' && readBy === 'phone' && (backups.google || backups.ai) && (
          <Button label={rereading === 'Reading…' ? 'Reading…' : `Read it again with ${backupName}`} kind="quiet" icon="eye-outline" disabled={rereading === 'Reading…'} onPress={readAgain} />
        )}
        {!!rereading && rereading !== 'Reading…' && <Text style={[type.small, { color: colors.danger }]}>{rereading}</Text>}
        {draft.method === 'label photo' && <Text style={type.small}>Fix anything the camera misread. Spelling slips are usually corrected for you.</Text>}
        {draft.method === 'label photo' && (
          <Button label="Add a photo of the other side" kind="secondary" icon="camera-outline" onPress={addPhoto} />
        )}
        {draft.method === 'label photo' && (draft.photos ?? 1) === 1 && (
          <Text style={type.small}>Rounded bottle or tube? The edges of each line get lost. Turn it and add a second photo (or hold the camera button and turn it slowly); the readings are joined.</Text>
        )}
      </View>

      {secs.length > 0 && (
        <Card tone="primary">
          <Text style={type.h}>This label has several languages</Text>
          <Text style={type.small}>Tap the one to use.</Text>
          {secs.map((s, i) => (
            <Pressable key={i} style={styles.section} onPress={() => setText(s)}>
              <Text numberOfLines={2} style={type.body}>{s}</Text>
            </Pressable>
          ))}
        </Card>
      )}

      {preview.length > 0 && (
        <View style={{ gap: space.sm }}>
          <SectionTitle>{`${preview.length - unknown} of ${preview.length} recognised`}</SectionTitle>
          <View style={styles.chips}>
            {preview.map((m, i) => {
              const kind = m.ingredient ? (m.method === 'variant' || m.method === 'fuzzy' || m.method === 'corrected' ? 'approx' : 'ok') : m.uncertain ? 'maybe' : 'unknown';
              return (
                <Pressable key={i} onPress={() => fix(m)} disabled={kind !== 'maybe'} style={[styles.chip, styles[kind]]}>
                  {kind === 'ok' && <Ionicons name="checkmark" size={14} color={colors.band.great} />}
                  {kind === 'approx' && <Ionicons name="sparkles-outline" size={14} color={colors.primary} />}
                  {kind === 'maybe' && <Ionicons name="help-circle" size={14} color={colors.warn} />}
                  {kind === 'unknown' && <Ionicons name="close-circle" size={14} color={colors.danger} />}
                  <Text style={styles.chipText}>
                    {m.item.name}
                    {kind === 'approx' && m.ingredient ? `  → ${displayName(m.ingredient.canonical_name)}` : ''}
                    {kind === 'maybe' ? `  → ${displayName(m.uncertain!.candidate.canonical_name)}? Tap to fix` : ''}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {unknown > 0 && <Text style={type.small}>{"Red ones aren't in the database yet. Check the spelling; otherwise they're looked up online after scoring."}</Text>}
        </View>
      )}

      <View style={{ gap: space.sm }}>
        <SectionTitle>What kind of product?</SectionTitle>
        <Segmented
          value={useType}
          onChange={setUseType}
          options={[{ value: 'ingested', label: 'Food', icon: 'nutrition-outline' }, { value: 'leave-on', label: 'Leave-on', icon: 'water-outline' }, { value: 'rinse-off', label: 'Rinse-off', icon: 'rainy-outline' }]}
        />
        <Text style={type.small}>Leave-on: creams, lotions, makeup. Rinse-off: shampoo, soap, toothpaste.</Text>
      </View>

      <Button label={useType ? 'Score it' : 'Choose a product type first'} icon="arrow-forward" onPress={go} disabled={!useType || !text.trim()} />
      {draft.method === 'label photo' && <Pill label="Retake photo" icon="camera" onPress={() => leave(() => retake('label', previous))} />}
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: { minHeight: 150, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: space.md, fontSize: 16, lineHeight: 22, color: colors.text, textAlignVertical: 'top' },
  section: { backgroundColor: colors.surface, borderRadius: radius.sm, padding: space.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, borderWidth: 1 },
  chipText: { color: colors.text, fontSize: 14 },
  ok: { borderColor: colors.line, backgroundColor: colors.surface },
  approx: { borderColor: '#C9DBE7', backgroundColor: colors.primarySoft },
  maybe: { borderColor: '#F2D9AE', backgroundColor: colors.warnSoft },
  unknown: { borderColor: '#F1C7C2', backgroundColor: colors.dangerSoft },
});
