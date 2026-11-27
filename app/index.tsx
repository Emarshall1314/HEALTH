// Scan: camera with a barcode / label-photo toggle, plus "type it".
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { normalizeBarcode, RETAIL_TYPES } from '../src/scan/barcode';
import { getDraft, resetDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { colors } from '../src/ui/theme';

type Mode = 'barcode' | 'label' | 'nutrition';

export default function Scan() {
  const params = useLocalSearchParams<{ mode?: Mode; keep?: string }>();
  const [mode, setMode] = useState<Mode>(params.mode ?? 'barcode');
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const handled = useRef(false);
  const [busy, setBusy] = useState(false);

  const onBarcode = useCallback((r: BarcodeScanningResult) => {
    if (handled.current) return;
    const code = normalizeBarcode(r.data, r.type);
    if (!code) return; // not a valid retail code; keep scanning
    handled.current = true;
    resetDraft({ method: 'barcode', barcode: code });
    router.push({ pathname: '/lookup', params: { code } });
    setTimeout(() => { handled.current = false; }, 1500);
  }, []);

  const takePhoto = async () => {
    if (!camera.current || busy) return;
    setBusy(true);
    try {
      // A still photo (not live frames) so you can crop it.
      const pic = await camera.current.takePictureAsync({ quality: 0.9 });
      if (!pic) return;
      if (mode === 'label' && params.keep !== '1') resetDraft({ method: 'label photo' });
      if (mode === 'label' && params.keep === '1') resetDraft({ ...getDraft(), method: 'label photo', text: '' });
      router.push({ pathname: '/crop', params: { uri: pic.uri, w: String(pic.width), h: String(pic.height), purpose: mode } });
    } finally {
      setBusy(false);
    }
  };

  if (!permission) return <View style={styles.page} />;
  if (!permission.granted) {
    return (
      <View style={[styles.page, styles.center]}>
        <Text style={styles.body}>The camera is used to read barcodes and ingredient labels. Photos stay on your phone.</Text>
        <Button label="Allow camera" onPress={requestPermission} />
        <Button label="Type the ingredients instead" kind="secondary" onPress={() => { resetDraft({ method: 'typed' }); router.push('/review'); }} />
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <CameraView
        ref={camera}
        style={styles.camera}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: [...RETAIL_TYPES] }}
        onBarcodeScanned={mode === 'barcode' ? onBarcode : undefined}
      />
      <View style={styles.hint}>
        <Text style={styles.hintText}>
          {mode === 'barcode' ? 'Point at the barcode' : mode === 'label' ? 'Photograph the ingredient list, flat and well lit' : 'Photograph the nutrition panel'}
        </Text>
      </View>
      <View style={styles.controls}>
        {mode !== 'nutrition' && (
          <View style={styles.toggle}>
            {(['barcode', 'label'] as const).map((m) => (
              <Pressable key={m} onPress={() => setMode(m)} style={[styles.toggleBtn, mode === m && styles.toggleOn]} accessibilityRole="button">
                <Text style={[styles.toggleText, mode === m && styles.toggleTextOn]}>{m === 'barcode' ? 'Barcode' : 'Label photo'}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {mode !== 'barcode' && <Button label={busy ? 'Taking photo…' : 'Take photo'} onPress={takePhoto} />}
        {mode !== 'nutrition' && (
          <Button label="Type it" kind="secondary" onPress={() => { resetDraft({ method: 'typed' }); router.push('/review'); }} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  center: { justifyContent: 'center', padding: 24, gap: 12 },
  body: { fontSize: 16, color: colors.text, lineHeight: 22 },
  camera: { flex: 1 },
  hint: { position: 'absolute', top: 16, left: 16, right: 16, alignItems: 'center' },
  hintText: { backgroundColor: 'rgba(0,0,0,0.55)', color: '#fff', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, overflow: 'hidden' },
  controls: { padding: 16, gap: 10, backgroundColor: colors.bg },
  toggle: { flexDirection: 'row', backgroundColor: colors.line, borderRadius: 10, padding: 3 },
  toggleBtn: { flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: 'center' },
  toggleOn: { backgroundColor: colors.card },
  toggleText: { color: colors.muted, fontWeight: '600' },
  toggleTextOn: { color: colors.text },
});
