// Hold-to-burst: read each photo on the phone, find the list in it, join them in the order taken, then check.
import { recognizeText } from '@infinitered/react-native-mlkit-text-recognition';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { ingredientStore } from '../src/data/db';
import { normalizeName } from '../src/engine/normalize';
import { joinBurst, type BurstReading } from '../src/scan/burst';
import { getDraft, updateDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { Ionicons } from '../src/ui/kit';
import { goToReview } from '../src/ui/nav';
import { colors, space, type } from '../src/ui/theme';

type Shot = { uri: string; w: number; h: number };

export default function Burst() {
  const { shots: raw, append } = useLocalSearchParams<{ shots: string; append?: string }>();
  const db = useSQLiteContext();
  const [shots] = useState<Shot[]>(() => { try { return JSON.parse(raw ?? '[]') as Shot[]; } catch { return []; } });
  const [done, setDone] = useState(0);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  useEffect(() => {
    (async () => {
      const readings: BurstReading[] = [];
      for (const s of shots) {
        try {
          const ocr = await recognizeText(s.uri);
          readings.push({ width: s.w, height: s.h, blocks: ocr.blocks.map((b) => ({ text: b.text, frame: b.frame, lines: b.lines.map((l) => ({ text: l.text, frame: l.frame })) })) });
        } catch { /* an unreadable photo is skipped */ }
        if (!mounted.current) return;
        setDone((d) => d + 1);
      }
      const store = ingredientStore(db);
      const d = getDraft();
      const adding = append === '1';
      const r = joinBurst(readings, (name) => !!store.findExact(normalizeName(name)), adding ? d.text : '');
      if (!mounted.current) return;
      if (!r.used) { setFailed(true); return; }
      updateDraft({
        text: r.text, photoUri: shots[0]?.uri, method: 'label photo', source: undefined, sourceUrl: undefined,
        photos: (adding ? (d.photos ?? 1) : 0) + r.used, lastJoin: { added: r.added, improved: r.improved }, textRev: (d.textRev ?? 0) + 1,
      });
      if (adding) goToReview();
      else router.replace('/review');
    })();
  }, [shots, db, append]);

  if (failed) {
    return (
      <View style={styles.page}>
        <Ionicons name="alert-circle-outline" size={44} color={colors.warn} />
        <Text style={[type.title, { textAlign: 'center' }]}>No ingredient list in these photos</Text>
        <Text style={[type.body, { textAlign: 'center' }]}>Hold the bottle so the list faces the camera, fill the frame with it, and turn slowly.</Text>
        <Button label="Try again" icon="camera" onPress={() => router.back()} />
        {shots[0] && (
          <Button label="Use the first photo and crop it" kind="secondary" onPress={() => router.replace({ pathname: '/crop', params: { uri: shots[0].uri, w: String(shots[0].w), h: String(shots[0].h), purpose: 'label', ...(append === '1' && { append: '1' }) } })} />
        )}
      </View>
    );
  }
  return (
    <View style={styles.page}>
      <ActivityIndicator size="large" color={colors.primary} />
      <Text style={type.h}>{`Reading photo ${Math.min(done + 1, shots.length)} of ${shots.length}`}</Text>
      <Text style={[type.small, { textAlign: 'center' }]}>Finding the ingredient list in each photo and joining them.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: space.xl, gap: space.lg, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
});
