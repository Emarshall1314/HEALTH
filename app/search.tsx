// Search by name: for products whose barcode isn't in the open databases, won't scan, or that have none.
// `alias` = a barcode you scanned that wasn't found: whatever you pick is saved under it for next time.
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Linking, StyleSheet, Text, View } from 'react-native';

import { searchProducts, type ProductHit } from '../src/lookup/findList';
import { PROVIDERS } from '../src/lookup/llm/providers';
import { activeLlmConfig } from '../src/lookup/llm/settings';
import { resetDraft } from '../src/state/draft';
import { Button } from '../src/ui/Button';
import { Card, Empty, Input, Ionicons, Pill } from '../src/ui/kit';
import { colors, displayName, space, type } from '../src/ui/theme';

type State = { kind: 'idle' } | { kind: 'busy' } | { kind: 'done'; hits: ProductHit[]; query: string } | { kind: 'error'; message: string };

export default function Search() {
  const { alias } = useLocalSearchParams<{ alias?: string }>();
  const db = useSQLiteContext();
  const [query, setQuery] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [aiSearches, setAiSearches] = useState(false);

  useEffect(() => {
    activeLlmConfig(db).then((c) => setAiSearches(!!c && PROVIDERS[c.provider].searches)).catch(() => setAiSearches(false));
  }, [db]);

  const run = async () => {
    const q = query.trim();
    if (q.length < 3) return;
    setState({ kind: 'busy' });
    try {
      const hits = await searchProducts(q);
      // Products with a list first.
      setState({ kind: 'done', query: q, hits: [...hits.filter((h) => h.ingredientsText), ...hits.filter((h) => !h.ingredientsText)] });
    } catch {
      setState({ kind: 'error', message: "Couldn't reach Open Beauty Facts or Open Food Facts. Check your connection." });
    }
  };

  const pick = (h: ProductHit) => {
    resetDraft({ method: 'barcode', ...(alias && { barcode: alias }) });
    router.replace({ pathname: '/lookup', params: { code: h.barcode, ...(alias && { alias }) } });
  };
  const askAi = (q: string) => {
    resetDraft({ method: alias ? 'barcode' : 'typed', ...(alias && { barcode: alias }) });
    router.replace({ pathname: '/lookup', params: { name: q, ...(alias && { alias }) } });
  };

  const q = state.kind === 'done' ? state.query : query.trim();
  const footer = (
    <View style={{ gap: space.sm, marginTop: space.md }}>
      {q.length >= 3 && state.kind !== 'busy' && (
        <>
          <Text style={type.small}>{state.kind === 'done' && state.hits.length ? 'Not the right one?' : 'Not listed?'}</Text>
          {aiSearches && <Button label={`Find the list for "${q}" with AI`} icon="sparkles-outline" kind="secondary" onPress={() => askAi(q)} />}
          <Button label="Search the web yourself" icon="globe-outline" kind="secondary" onPress={() => Linking.openURL(`https://duckduckgo.com/?q=${encodeURIComponent(`${q} ingredients`)}`)} />
        </>
      )}
      <Button label="Type or paste the list" icon="create-outline" kind="quiet" onPress={() => { resetDraft({ method: 'typed', ...(alias && { barcode: alias }) }); router.replace('/review'); }} />
    </View>
  );

  return (
    <FlatList
      style={styles.page}
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      data={state.kind === 'done' ? state.hits : []}
      keyExtractor={(h) => `${h.source}-${h.barcode}`}
      ListHeaderComponent={
        <View style={{ gap: space.md }}>
          <Input icon="search" value={query} onChangeText={setQuery} onClear={() => setQuery('')} placeholder="Brand and product, e.g. Maybelline Lash Sensational"
            autoFocus returnKeyType="search" onSubmitEditing={run} autoCorrect={false} />
          <Button label="Search" icon="search" onPress={run} disabled={query.trim().length < 3 || state.kind === 'busy'} />
          {alias && <Text style={type.small}>{`Barcode ${alias} wasn't found. Whatever you pick is saved under it, so next time the scan just works.`}</Text>}
          {state.kind === 'busy' && <ActivityIndicator color={colors.primary} />}
          {state.kind === 'error' && <Text style={[type.small, { color: colors.danger }]}>{state.message}</Text>}
        </View>
      }
      ListEmptyComponent={state.kind === 'done' ? <Empty icon="search" title="No products found">Try fewer words, or just the brand and product line.</Empty> : undefined}
      ListFooterComponent={footer}
      renderItem={({ item: h }) => (
        <Card onPress={() => pick(h)}>
          <View style={styles.row}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={type.h} numberOfLines={2}>{displayName(h.name)}</Text>
              <Text style={type.small}>{[h.brand, h.source === 'OBF' ? 'Open Beauty Facts' : 'Open Food Facts'].filter(Boolean).join(' · ')}</Text>
            </View>
            {h.ingredientsText ? <Pill label="Has list" icon="checkmark" /> : <Pill label="No list" />}
            <Ionicons name="chevron-forward" size={18} color={colors.faint} />
          </View>
        </Card>
      )}
    />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  list: { padding: space.lg, gap: space.sm, paddingBottom: 48 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
