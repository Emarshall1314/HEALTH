// Product lookup: cache first, then Open Food Facts / Open Beauty Facts. No usable ingredient list
// (common for makeup: it's on the box you threw away) -> look for it online -> otherwise photo, search or type.
// Opened with `code` (a barcode) or `name` (from the search screen). `alias` = the barcode you scanned,
// when you picked the product by name: the list is saved under it so the next scan finds it.
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, StyleSheet, Text, View } from 'react-native';

import { answerCache, fromOff, getProduct, ingredientStore, saveProduct, type CachedProduct } from '../src/data/db';
import { findListOnline } from '../src/lookup/findList';
import { PROVIDERS } from '../src/lookup/llm/providers';
import { activeLlmConfig } from '../src/lookup/llm/settings';
import { lookupBarcode } from '../src/lookup/off';
import { ingredientsLookUsable } from '../src/pipeline';
import { getDraft, updateDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { Card, Ionicons, Screen } from '../src/ui/kit';
import { goToResult, photoStep } from '../src/ui/nav';
import { colors, displayName, space, type } from '../src/ui/theme';

type State =
  | { kind: 'loading'; what: string }
  | { kind: 'none'; reason: string; name?: string; brand?: string; tried: string[]; notFound?: boolean };

export default function Lookup() {
  const { code, name, alias } = useLocalSearchParams<{ code?: string; name?: string; alias?: string }>();
  const db = useSQLiteContext();
  const [state, setState] = useState<State>({ kind: 'loading', what: code ? `Looking up ${code}…` : `Looking for ${name}…` });

  useEffect(() => {
    let cancelled = false;
    const now = () => new Date().toISOString();
    (async () => {
      const store = ingredientStore(db);
      let product: CachedProduct | null = null;
      if (code) {
        const cached = getProduct(db, code);
        product = cached && !cached.stale ? cached : null;
        if (!product) {
          const res = await lookupBarcode(code);
          if (res.status === 'found') {
            const fresh = fromOff(res.product);
            // Never replace a list you photographed, or one found online, with a missing or worse one.
            if (cached?.ingredientsRaw && (cached.source === 'label photo' || (cached.source === 'web' && !ingredientsLookUsable(fresh.ingredientsRaw, store)))) {
              Object.assign(fresh, { ingredientsRaw: cached.ingredientsRaw, source: cached.source, ...(cached.sourceUrl && { sourceUrl: cached.sourceUrl }) });
            }
            saveProduct(db, fresh);
            product = fresh;
          } else if (cached) {
            product = cached; // offline: an old copy beats nothing
          } else {
            if (!cancelled) {
              setState(res.status === 'offline'
                ? { kind: 'none', reason: "You're offline and this product isn't saved yet.", tried: [] }
                : { kind: 'none', reason: "This barcode isn't in Open Beauty Facts or Open Food Facts yet.", tried: [], notFound: true });
            }
            return;
          }
        }
      } else if (name) {
        // Picked by name with no product entry: what the AI finds is all there is.
        product = { barcode: alias ?? '', name, productType: 'beauty', useType: 'leave-on', ingredientsRaw: null, source: 'web', fetchedAt: now(), nutriments: null, foodCategory: null };
      }
      if (cancelled || !product) return;

      updateDraft({
        ...(code && { method: 'barcode' as const }),
        ...(product.barcode && { barcode: product.barcode }), ...(alias && { barcode: alias }),
        name: product.name, brand: product.brand, source: product.source, sourceUrl: product.sourceUrl, fetchedAt: product.fetchedAt,
        // By name we don't know what kind of product it is: the review screen asks.
        useType: code ? (product.productType === 'food' ? 'ingested' : product.useType) : null,
        nutriments: product.nutriments, foodCategory: product.foodCategory, novaGroup: product.novaGroup,
      });
      const done = (text: string) => {
        updateDraft({ text });
        if (getDraft().useType) goToResult();
        else router.replace('/review');
      };
      if (ingredientsLookUsable(product.ingredientsRaw, store)) {
        if (alias && alias !== product.barcode) saveProduct(db, { ...product, barcode: alias });
        done(product.ingredientsRaw!);
        return;
      }

      // No list: look for it online.
      setState({ kind: 'loading', what: 'No ingredient list on file. Looking for it online…' });
      const llm = await activeLlmConfig(db).catch(() => null);
      const r = await findListOnline(
        { name: product.name, brand: product.brand, ...(code && { barcode: code }), productType: product.productType },
        { store, llm, llmSearches: llm ? PROVIDERS[llm.provider].searches : false, ...(llm && { cache: answerCache(db, llm.provider, llm.model) }) },
      );
      if (cancelled) return;
      if (r.found) {
        const withList: CachedProduct = { ...product, ingredientsRaw: r.found.text, source: 'web', sourceUrl: r.found.sourceUrl, fetchedAt: now() };
        for (const b of new Set([product.barcode, alias].filter(Boolean) as string[])) saveProduct(db, { ...withList, barcode: b });
        updateDraft({ source: 'web', sourceUrl: r.found.sourceUrl, fetchedAt: withList.fetchedAt });
        done(r.found.text);
        return;
      }
      setState({
        kind: 'none', name: product.name, brand: product.brand, tried: r.tried,
        reason: r.offline ? "You're offline, so the list couldn't be looked for online."
          : product.ingredientsRaw ? 'The ingredient list on file looks incomplete or garbled, and no better one was found online.'
            : "There's no ingredient list on file for this product, and none was found online.",
      });
    })();
    return () => { cancelled = true; };
  }, [code, name, alias, db]);

  if (state.kind === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={[type.small, { textAlign: 'center' }]}>{state.what}</Text>
      </View>
    );
  }

  const query = [state.brand, state.name].filter(Boolean).join(' ');
  return (
    <Screen>
      <View style={{ alignItems: 'center', gap: space.sm }}>
        <Ionicons name="document-text-outline" size={44} color={colors.primary} />
        {state.name && <Text style={[type.title, { textAlign: 'center' }]}>{displayName(state.name)}</Text>}
        <Text style={[type.body, { textAlign: 'center' }]}>{state.reason}</Text>
      </View>
      {state.tried.length > 0 && (
        <Card>
          {state.tried.map((t) => <Text key={t} style={type.small}>• {t}</Text>)}
        </Card>
      )}
      <Text style={type.small}>
        {"Makeup often has the list only on the box, a peel-off label, or the base of the tube. A photo of any of those works, and it's the most reliable source."}
      </Text>
      <Button label="Photograph the list" icon="camera" onPress={() => photoStep('label', 'replace')} />
      {state.notFound && <Button label="Search by name" icon="search" kind="secondary" onPress={() => router.replace({ pathname: '/search', params: { ...(code && { alias: code }) } })} />}
      {query !== '' && (
        <Button label="Search the web yourself" icon="globe-outline" kind="secondary"
          onPress={() => Linking.openURL(`https://duckduckgo.com/?q=${encodeURIComponent(`${query} ingredients`)}`)} />
      )}
      <Button label="Type or paste the list" icon="create-outline" kind="quiet" onPress={() => router.replace('/review')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, padding: space.xl, gap: space.lg, justifyContent: 'center', backgroundColor: colors.bg },
});
