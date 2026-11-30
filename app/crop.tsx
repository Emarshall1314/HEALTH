// The photo with a box around the ingredient list (or nutrition table), found automatically from
// on-device OCR of the whole photo. Drag the box or its corners if it's off, then use the text inside
// (read a second time, closer, from just the box: src/scan/reread.ts).
import { recognizeText, type Text as OcrText } from '@infinitered/react-native-mlkit-text-recognition';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, PanResponder, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { findRegion, linesOf, textInBox, type Box } from '../src/scan/findRegion';
import { useSQLiteContext } from 'expo-sqlite';

import { ingredientStore } from '../src/data/db';
import { normalizeName } from '../src/engine/normalize';
import { mergeReadings } from '../src/scan/mergeText';
import { backupReaders, readWithBackups, type ReadBy } from '../src/scan/backup';
import { labelReadingScore, looksWeak, nutritionReadingScore, pickReading, rereadPlan } from '../src/scan/reread';
import { getDraft, updateDraft } from '../src/state/draft';
import { goToReview } from '../src/ui/nav';
import { Button } from '../src/ui/Button';
import { Ionicons } from '../src/ui/kit';
import { colors, radius, space, type } from '../src/ui/theme';

const HANDLE = 34;
const MIN = 50;

type Rect = { x: number; y: number; w: number; h: number };
type Fit = { scale: number; dw: number; dh: number; ox: number; oy: number };

function clamp(r: Rect, f: Fit): Rect {
  const x = Math.max(f.ox, Math.min(r.x, f.ox + f.dw - MIN));
  const y = Math.max(f.oy, Math.min(r.y, f.oy + f.dh - MIN));
  return { x, y, w: Math.max(MIN, Math.min(r.w, f.ox + f.dw - x)), h: Math.max(MIN, Math.min(r.h, f.oy + f.dh - y)) };
}
const toView = (b: Box, f: Fit): Rect => ({ x: f.ox + b.left * f.scale, y: f.oy + b.top * f.scale, w: (b.right - b.left) * f.scale, h: (b.bottom - b.top) * f.scale });
const toImage = (r: Rect, f: Fit): Box => ({ left: (r.x - f.ox) / f.scale, top: (r.y - f.oy) / f.scale, right: (r.x + r.w - f.ox) / f.scale, bottom: (r.y + r.h - f.oy) / f.scale });

export default function Crop() {
  const { uri, w, h, purpose, append } = useLocalSearchParams<{ uri: string; w: string; h: string; purpose: 'label' | 'nutrition'; append?: string }>();
  const db = useSQLiteContext();
  const imgW = Number(w), imgH = Number(h);
  const [st, setSt] = useState<{ r: Rect; f: Fit } | null>(null);
  const [ocr, setOcr] = useState<OcrText | null>(null);
  const [detect, setDetect] = useState<'reading' | 'found' | 'not-found' | 'failed'>('reading');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');

  // Read the whole photo once, on the phone, and look for the list.
  useEffect(() => {
    let alive = true;
    recognizeText(uri)
      .then((res) => { if (alive) setOcr(res); })
      .catch(() => { if (alive) setDetect('failed'); });
    return () => { alive = false; };
  }, [uri]);

  // Once both the OCR and the on-screen size are known, put the box around what was found.
  useEffect(() => {
    if (!ocr || !st || detect !== 'reading') return;
    const blocks = ocr.blocks.map((b) => ({ text: b.text, frame: b.frame, lines: b.lines.map((l) => ({ text: l.text, frame: l.frame })) }));
    const region = findRegion(blocks, imgW, imgH, purpose);
    setDetect(region ? 'found' : 'not-found'); // eslint-disable-line react-hooks/set-state-in-effect
    if (region) setSt((cur) => (cur ? { f: cur.f, r: clamp(toView(region, cur.f), cur.f) } : cur));
  }, [ocr, st, detect, imgW, imgH, purpose]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    const scale = Math.min(width / imgW, height / imgH);
    const f = { scale, dw: imgW * scale, dh: imgH * scale, ox: (width - imgW * scale) / 2, oy: (height - imgH * scale) / 2 };
    setSt((cur) => cur ? { f, r: clamp(toView(toImage(cur.r, cur.f), f), f) } : { f, r: { x: f.ox + f.dw * 0.08, y: f.oy + f.dh * 0.2, w: f.dw * 0.84, h: f.dh * 0.6 } });
  };

  const [responders] = useState(() => {
    let start: Rect | null = null;
    const make = (corner: 'tl' | 'br' | 'move') =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderGrant: () => setSt((cur) => { start = cur?.r ?? null; return cur; }),
        onPanResponderMove: (_e, g) => setSt((cur) => {
          if (!cur || !start) return cur;
          const s0 = start;
          const next = corner === 'tl' ? { x: s0.x + g.dx, y: s0.y + g.dy, w: s0.w - g.dx, h: s0.h - g.dy }
            : corner === 'br' ? { ...s0, w: s0.w + g.dx, h: s0.h + g.dy }
            : { ...s0, x: s0.x + g.dx, y: s0.y + g.dy };
          return { f: cur.f, r: clamp(next, cur.f) };
        }),
      });
    return { move: make('move'), tl: make('tl'), br: make('br') };
  });

  // Reading can take a moment; if you press back meanwhile, don't navigate from a screen that's gone.
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const use = async () => {
    if (!st) return;
    setBusy(true);
    setError('');
    try {
      const box = toImage(st.r, st.f);
      const lines = ocr ? linesOf(ocr.blocks) : [];
      const first = textInBox(lines, box, imgW, imgH, purpose);
      // A closer read of just the box, from the full-size photo, enlarged when the print is small: it often gets
      // coloured, condensed or tiny print the whole-photo read missed. The better of the two readings is used.
      let closer = '';
      let cropUri: string | undefined;
      const inBox = lines.filter((l) => { const cy = (l.frame.top + l.frame.bottom) / 2; return cy >= box.top && cy <= box.bottom; });
      const plan = rereadPlan(box, imgW, imgH, inBox.map((l) => l.frame.bottom - l.frame.top));
      if (plan) {
        try {
          let ctx = ImageManipulator.manipulate(uri).crop({ originX: plan.originX, originY: plan.originY, width: plan.width, height: plan.height });
          if (plan.scale > 1) ctx = ctx.resize({ width: Math.round(plan.width * plan.scale) });
          const saved = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
          cropUri = saved.uri;
          closer = (await recognizeText(saved.uri)).text;
        } catch {
          closer = ''; // the first reading still stands
        }
      }
      const store = ingredientStore(db);
      const isKnown = (name: string) => !!store.findExact(normalizeName(name));
      const score = purpose === 'nutrition' ? nutritionReadingScore : (t: string) => labelReadingScore(t, isKnown);
      let text = pickReading([first, closer], score).text;
      let readBy: ReadBy = 'phone';
      // Still poor (coloured, curved, tiny print): try the backup readers you've set up, and keep the best reading.
      if (cropUri && looksWeak(text, purpose, isKnown)) {
        const { google, ai } = await backupReaders(db);
        if (google || ai) {
          if (!mounted.current) return;
          setStage(google ? 'Reading it with Google…' : 'Reading it with your AI…');
          const backups = await readWithBackups(db, cropUri, purpose);
          const best = pickReading([text, ...backups.map((b) => b.text)], score);
          if (best.index > 0) { text = best.text; readBy = backups[best.index - 1].by; }
        }
      }
      if (!mounted.current) return;
      if (!text.trim()) throw new Error('No text found in the box. Try again closer, flatter, with more light.');
      if (purpose === 'nutrition') {
        updateDraft({ nutritionOcr: text, readBy });
        router.replace('/nutrition');
      } else {
        if (append === '1') {
          // Another side of the same bottle: join it to what the check screen has, keeping the complete readings.
          const d = getDraft();
          const merged = mergeReadings(d.text, text, isKnown);
          updateDraft({ text: merged.text, photos: (d.photos ?? 1) + 1, lastJoin: { added: merged.added, improved: merged.improved }, textRev: (d.textRev ?? 0) + 1, ...(readBy !== 'phone' && { readBy }) });
          goToReview();
        } else {
          updateDraft({ text, photoUri: uri, cropUri, readBy, method: 'label photo', source: undefined, sourceUrl: undefined, photos: 1, lastJoin: undefined });
          router.replace('/review');
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setStage('');
    }
  };

  const status = detect === 'reading' ? { icon: null, text: 'Reading the label…' }
    : detect === 'found' ? { icon: 'checkmark-circle' as const, text: purpose === 'nutrition' ? 'Found the nutrition table. Adjust the box if needed.' : 'Found the ingredient list. Adjust the box if needed.' }
    : { icon: 'scan-outline' as const, text: purpose === 'nutrition' ? 'Drag the box around the nutrition table.' : 'Drag the box around the ingredient list.' };

  return (
    <View style={styles.page}>
      <View style={styles.stage} onLayout={onLayout} testID="crop-stage">
        <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
        {st && (
          <>
            <View {...responders.move.panHandlers} style={[styles.rect, { left: st.r.x, top: st.r.y, width: st.r.w, height: st.r.h }]} />
            <View {...responders.tl.panHandlers} style={[styles.handle, { left: st.r.x - HANDLE / 2, top: st.r.y - HANDLE / 2 }]} />
            <View {...responders.br.panHandlers} style={[styles.handle, { left: st.r.x + st.r.w - HANDLE / 2, top: st.r.y + st.r.h - HANDLE / 2 }]} />
          </>
        )}
      </View>
      <View style={styles.panel}>
        <View style={styles.status}>
          {status.icon ? <Ionicons name={status.icon} size={18} color={detect === 'found' ? colors.band.great : colors.muted} /> : <ActivityIndicator size="small" />}
          <Text style={type.small}>{status.text}</Text>
        </View>
        {!!stage && <Text style={type.small}>{stage}</Text>}
        {!!error && <Text style={[type.small, { color: colors.danger }]}>{error}</Text>}
        <View style={styles.buttons}>
          <View style={{ flex: 1 }}><Button label="Retake" kind="secondary" icon="camera" onPress={() => router.back()} /></View>
          <View style={{ flex: 2 }}><Button label={busy ? 'Reading…' : 'Use this text'} icon="checkmark" disabled={busy || !st} onPress={use} /></View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#111' },
  stage: { flex: 1 },
  rect: { position: 'absolute', borderWidth: 2.5, borderColor: '#fff', borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.10)' },
  handle: { position: 'absolute', width: HANDLE, height: HANDLE, borderRadius: HANDLE / 2, backgroundColor: '#fff', borderWidth: 3, borderColor: colors.primary },
  panel: { padding: space.lg, gap: space.md, backgroundColor: colors.bg, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  buttons: { flexDirection: 'row', gap: space.md },
});
