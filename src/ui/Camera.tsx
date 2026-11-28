// The camera. On the Scan screen: barcode / label-photo switch plus "type it".
// As a step inside a scan (photograph the label or the nutrition table for the product you're looking at): fixed mode.
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, useIsFocused } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { normalizeBarcode, RETAIL_TYPES } from '../scan/barcode';
import { resetDraft } from '../state/draft';
import { Button } from './Button';
import { Ionicons, Segmented } from './kit';
import { colors, radius, space, type } from './theme';

export type CameraMode = 'barcode' | 'label' | 'nutrition';
type Mode = CameraMode;

/** Fractions of the phone's maximum zoom. */
const ZOOMS: [number, string][] = [[0, '1×'], [0.1, '+'], [0.25, '++']];

const HINT: Record<Mode, string> = {
  barcode: 'Point at the barcode',
  label: 'Photograph the ingredient list (on makeup it may be on the box or base). Flat and well lit works best',
  nutrition: 'Photograph the nutrition table',
};

/** `step`: a photo for the scan in progress (keeps its barcode and name); no switch, no "type it". */
/** `append`: another photo of the same list, joined to the reading so far. */
export function Camera({ initialMode = 'barcode', step = false, append = false }: { initialMode?: Mode; step?: boolean; append?: boolean }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  // Only the screen in view runs the camera: one behind another screen would keep reading barcodes
  // and hold the camera the next screen needs.
  const focused = useIsFocused();
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const handled = useRef(false);
  const [busy, setBusy] = useState(false);
  const [torch, setTorch] = useState(false);
  // Tiny print (lipstick bases, mascara tubes): zoom in instead of holding the phone too close to focus.
  const [zoom, setZoom] = useState(0);

  const typeIt = () => { resetDraft({ method: 'typed' }); router.push('/review'); };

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
      // A still photo (not live frames) so the whole label can be read and the list found in it.
      const pic = await camera.current.takePictureAsync({ quality: 0.9 });
      if (!pic) return;
      // A new scan starts here; a photo step leaves the scan as it is until the photo is actually used (back out and nothing changed).
      if (mode === 'label' && !step) resetDraft({ method: 'label photo' });
      router.push({ pathname: '/crop', params: { uri: pic.uri, w: String(pic.width), h: String(pic.height), purpose: mode, ...(append && { append: '1' }) } });
    } finally {
      setBusy(false);
    }
  };

  if (!permission) return <View style={styles.page} />;
  if (!permission.granted) {
    return (
      <View style={[styles.page, styles.permission]}>
        <Ionicons name="camera" size={48} color={colors.primary} />
        <Text style={type.title}>Camera access</Text>
        <Text style={[type.body, { textAlign: 'center' }]}>The camera reads barcodes and ingredient labels. Photos stay on your phone.</Text>
        <Button label="Allow camera" icon="camera" onPress={requestPermission} />
        <Button label="Type the ingredients instead" kind="quiet" onPress={typeIt} />
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <View style={styles.cameraWrap}>
        {focused && <CameraView
          ref={camera}
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          zoom={zoom}
          barcodeScannerSettings={{ barcodeTypes: [...RETAIL_TYPES] }}
          onBarcodeScanned={mode === 'barcode' ? onBarcode : undefined}
        />}
        {mode === 'barcode' && <View style={styles.barcodeFrame} pointerEvents="none" />}
        <View style={styles.zoomRow}>
          {ZOOMS.map(([z, label]) => (
            <Pressable key={label} onPress={() => setZoom(z)} style={[styles.zoom, zoom === z && styles.zoomOn]} accessibilityRole="button" accessibilityState={{ selected: zoom === z }} accessibilityLabel={`Zoom ${label}`}>
              <Text style={[styles.zoomText, zoom === z && { color: '#000' }]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.hint} pointerEvents="none">
          <Text style={styles.hintText}>{append ? 'Turn the bottle and photograph the rest of the list' : HINT[mode]}</Text>
        </View>
      </View>

      <View style={styles.panel}>
        {!step && (
          <Segmented
            value={mode}
            onChange={(m) => setMode(m)}
            options={[{ value: 'barcode', label: 'Barcode', icon: 'barcode-outline' }, { value: 'label', label: 'Label photo', icon: 'document-text-outline' }]}
          />
        )}
        <View style={styles.actions}>
          <Pressable onPress={typeIt} disabled={step} style={styles.side} accessibilityRole="button" accessibilityLabel="Type the ingredients">
            {!step && <><Ionicons name="create-outline" size={22} color={colors.text} /><Text style={type.small}>Type it</Text></>}
          </Pressable>
          {mode === 'barcode' ? (
            <View style={styles.shutterPlaceholder}><Ionicons name="scan-outline" size={30} color={colors.faint} /></View>
          ) : (
            <Pressable onPress={takePhoto} style={styles.shutter} accessibilityRole="button" accessibilityLabel="Take photo">
              {busy ? <ActivityIndicator color={colors.primary} /> : <View style={styles.shutterInner} />}
            </Pressable>
          )}
          <Pressable onPress={() => setTorch((t) => !t)} style={styles.side} accessibilityRole="switch" accessibilityState={{ checked: torch }} accessibilityLabel="Torch">
            <Ionicons name={torch ? 'flashlight' : 'flashlight-outline'} size={22} color={torch ? colors.primary : colors.text} />
            <Text style={type.small}>{torch ? 'Torch on' : 'Torch'}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  permission: { alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.lg },
  cameraWrap: { flex: 1, marginHorizontal: space.md, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: '#000' },
  barcodeFrame: { position: 'absolute', left: '12%', right: '12%', top: '38%', height: '22%', borderWidth: 3, borderColor: 'rgba(255,255,255,0.9)', borderRadius: radius.md },
  zoomRow: { position: 'absolute', bottom: space.md, alignSelf: 'center', flexDirection: 'row', gap: 6, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: radius.pill, padding: 4 },
  zoom: { minWidth: 40, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  zoomOn: { backgroundColor: 'rgba(255,255,255,0.9)' },
  zoomText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  hint: { position: 'absolute', top: space.md, left: space.md, right: space.md, alignItems: 'center' },
  hintText: { backgroundColor: 'rgba(0,0,0,0.55)', color: '#fff', paddingHorizontal: 14, paddingVertical: 7, borderRadius: radius.pill, overflow: 'hidden', fontSize: 14 },
  panel: { padding: space.lg, gap: space.lg },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  side: { width: 72, alignItems: 'center', gap: 2 },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  shutterInner: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.primary },
  shutterPlaceholder: { width: 76, height: 76, alignItems: 'center', justifyContent: 'center' },
});
