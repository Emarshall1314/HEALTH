// Crop the still photo to the ingredient list (or nutrition panel), then run on-device OCR.
import { recognizeText } from '@infinitered/react-native-mlkit-text-recognition';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Image, PanResponder, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { updateDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { colors } from '../src/ui/theme';

const HANDLE = 36;
const MIN = 60;

type Rect = { x: number; y: number; w: number; h: number };
type Fit = { scale: number; dw: number; dh: number; ox: number; oy: number };

function clamp(r: Rect, f: Fit): Rect {
  const x = Math.max(f.ox, Math.min(r.x, f.ox + f.dw - MIN));
  const y = Math.max(f.oy, Math.min(r.y, f.oy + f.dh - MIN));
  return { x, y, w: Math.max(MIN, Math.min(r.w, f.ox + f.dw - x)), h: Math.max(MIN, Math.min(r.h, f.oy + f.dh - y)) };
}

export default function Crop() {
  const { uri, w, h, purpose } = useLocalSearchParams<{ uri: string; w: string; h: string; purpose: 'label' | 'nutrition' }>();
  const imgW = Number(w);
  const imgH = Number(h);
  // The crop box and the area the photo occupies on screen ("contain" fit), kept together so the
  // gesture handlers can clamp with functional updates and need no refs.
  const [st, setSt] = useState<{ r: Rect; f: Fit } | null>(null);
  const [status, setStatus] = useState<'idle' | 'reading' | 'error'>('idle');
  const [error, setError] = useState('');

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    const scale = Math.min(width / imgW, height / imgH);
    const f = { scale, dw: imgW * scale, dh: imgH * scale, ox: (width - imgW * scale) / 2, oy: (height - imgH * scale) / 2 };
    setSt({ f, r: { x: f.ox + f.dw * 0.08, y: f.oy + f.dh * 0.2, w: f.dw * 0.84, h: f.dh * 0.6 } });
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

  const rect = st?.r;
  const fit = st?.f;

  const read = async () => {
    if (!rect || !fit) return;
    setStatus('reading');
    try {
      const crop = {
        originX: Math.max(0, Math.round((rect.x - fit.ox) / fit.scale)),
        originY: Math.max(0, Math.round((rect.y - fit.oy) / fit.scale)),
        width: Math.round(rect.w / fit.scale),
        height: Math.round(rect.h / fit.scale),
      };
      crop.width = Math.min(crop.width, imgW - crop.originX);
      crop.height = Math.min(crop.height, imgH - crop.originY);
      const ref = await ImageManipulator.manipulate(uri).crop(crop).renderAsync();
      const saved = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.95 });
      const result = await recognizeText(saved.uri); // on-device ML Kit, works offline
      if (!result.text.trim()) throw new Error('No text found. Try again closer, flatter and with more light.');
      if (purpose === 'nutrition') {
        updateDraft({ nutritionOcr: result.text });
        router.replace('/nutrition');
      } else {
        updateDraft({ text: result.text, photoUri: saved.uri, method: 'label photo' });
        router.replace('/review');
      }
    } catch (e) {
      setError((e as Error).message);
      setStatus('error');
    }
  };

  return (
    <View style={styles.page}>
      <View style={styles.stage} onLayout={onLayout}>
        <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
        {rect && (
          <>
            <View {...responders.move.panHandlers} style={[styles.rect, { left: rect.x, top: rect.y, width: rect.w, height: rect.h }]} />
            <View {...responders.tl.panHandlers} style={[styles.handle, { left: rect.x - HANDLE / 2, top: rect.y - HANDLE / 2 }]} />
            <View {...responders.br.panHandlers} style={[styles.handle, { left: rect.x + rect.w - HANDLE / 2, top: rect.y + rect.h - HANDLE / 2 }]} />
          </>
        )}
      </View>
      <View style={styles.controls}>
        <Text style={styles.muted}>
          {purpose === 'nutrition' ? 'Drag the box around the nutrition table.' : 'Drag the box around the ingredient list only. On labels in several languages, pick one.'}
        </Text>
        {status === 'error' && <Text style={styles.error}>{error}</Text>}
        {status === 'reading' ? <ActivityIndicator /> : <Button label="Read text" onPress={read} />}
        <Button label="Retake" kind="secondary" onPress={() => router.back()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000' },
  stage: { flex: 1 },
  rect: { position: 'absolute', borderWidth: 2, borderColor: '#fff', backgroundColor: 'rgba(255,255,255,0.08)' },
  handle: { position: 'absolute', width: HANDLE, height: HANDLE, borderRadius: HANDLE / 2, backgroundColor: '#fff', borderWidth: 3, borderColor: colors.accent },
  controls: { padding: 16, gap: 10, backgroundColor: colors.bg },
  muted: { color: colors.muted },
  error: { color: colors.danger },
});
