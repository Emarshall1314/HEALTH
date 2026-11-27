// Barcode lookup: cache first, then Open Food Facts / Open Beauty Facts.
// No usable ingredient list (missing, junk, not found, offline) -> label photo.
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { fromOff, getProduct, ingredientStore, saveProduct } from '../src/data/db';
import { lookupBarcode } from '../src/lookup/off';
import { ingredientsLookUsable } from '../src/pipeline';
import { updateDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { colors } from '../src/ui/theme';

type State = { kind: 'loading' } | { kind: 'photo'; reason: string; name?: string };

export default function Lookup() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const db = useSQLiteContext();
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const store = ingredientStore(db);
      const cached = getProduct(db, code);
      let product = cached && !cached.stale ? cached : null;
      if (!product) {
        const res = await lookupBarcode(code);
        if (res.status === 'found') {
          const fresh = fromOff(res.product);
          // Never replace label-photo text you already checked with crowd data.
          if (cached?.source === 'label photo' && cached.ingredientsRaw) { fresh.ingredientsRaw = cached.ingredientsRaw; fresh.source = cached.source; }
          saveProduct(db, fresh);
          product = { ...fresh, stale: false };
        } else if (cached) {
          product = cached; // offline: an old copy beats nothing
        } else if (!cancelled) {
          setState({ kind: 'photo', reason: res.status === 'offline' ? "You're offline and this product isn't saved yet." : 'This barcode isn\'t in Open Food Facts or Open Beauty Facts yet.' });
          return;
        }
      }
      if (cancelled || !product) return;
      updateDraft({
        name: product.name, brand: product.brand, source: product.source, fetchedAt: product.fetchedAt, useType: product.productType === 'food' ? 'ingested' : product.useType,
        nutriments: product.nutriments, foodCategory: product.foodCategory, novaGroup: product.novaGroup,
      });
      if (!ingredientsLookUsable(product.ingredientsRaw, store)) {
        setState({ kind: 'photo', name: product.name, reason: product.ingredientsRaw ? 'The ingredient list on file looks incomplete or garbled.' : 'There is no ingredient list on file for this product.' });
        return;
      }
      updateDraft({ text: product.ingredientsRaw! });
      router.replace('/result');
    })();
    return () => { cancelled = true; };
  }, [code, db]);

  if (state.kind === 'loading') {
    return (
      <View style={styles.page}>
        <ActivityIndicator />
        <Text style={styles.muted}>Looking up {code}…</Text>
      </View>
    );
  }
  return (
    <View style={styles.page}>
      {state.name && <Text style={styles.title}>{state.name}</Text>}
      <Text style={styles.body}>{state.reason}</Text>
      <Text style={styles.body}>A photo of the ingredient label works offline and is the more reliable source anyway.</Text>
      <Button label="Photograph the label" onPress={() => router.replace({ pathname: '/', params: { mode: 'label', keep: '1' } })} />
      <Button label="Type it instead" kind="secondary" onPress={() => router.replace('/review')} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, gap: 14, justifyContent: 'center', backgroundColor: colors.bg },
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  body: { fontSize: 16, lineHeight: 22, color: colors.text },
  muted: { color: colors.muted, textAlign: 'center' },
});
