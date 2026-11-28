// Ingredients the AI assessed: what it found and where. Nothing here needs your review;
// "Don't use" is there if one looks wrong, and it can be undone.
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';

import { setEntryUsed } from '../src/data/db';
import { AI_REFRESH_DAYS } from '../src/lookup/config';
import { activeLlmConfig } from '../src/lookup/llm/settings';
import { bumpDataVersion } from '../src/state/dataVersion';
import { ago } from '../src/ui/bits';
import { Button } from '../src/ui/Button';
import { Card, Empty, Input, Notice, Pill, Segmented } from '../src/ui/kit';
import { colors, space, type } from '../src/ui/theme';

type Row = { id: string; canonical_name: string; evidence_level: string; assessed_at: string | null; summary: string | null; status: string; flags: number; sources: number };
type Tab = 'used' | 'unused';

const EVIDENCE: Record<string, string> = { robust: 'Robust evidence', moderate: 'Moderate evidence', limited: 'Limited evidence', none: 'No safety data' };

export default function AiEntries() {
  const db = useSQLiteContext();
  const load = useCallback(() => db.getAllSync<Row>(
    `SELECT i.id, i.canonical_name, i.evidence_level, i.assessed_at, i.summary, i.status,
            (SELECT count(*) FROM flags f WHERE f.ingredient_id = i.id) AS flags,
            (SELECT count(DISTINCT f.source_url) FROM flags f WHERE f.ingredient_id = i.id) + (i.source_url IS NOT NULL) AS sources
     FROM ingredients i WHERE i.origin = 'LLM' AND i.status != 'curated' ORDER BY i.assessed_at DESC`), [db]);
  const [rows, setRows] = useState<Row[]>(load);
  const [tab, setTab] = useState<Tab>('used');
  const [query, setQuery] = useState('');
  const [aiOn, setAiOn] = useState<boolean | null>(null);

  useFocusEffect(useCallback(() => {
    setRows(load());
    activeLlmConfig(db).then((c) => setAiOn(!!c)).catch(() => setAiOn(false));
  }, [db, load]));

  const toggle = (r: Row) => {
    setEntryUsed(db, r.id, r.status === 'rejected');
    bumpDataVersion();
    setRows(load());
  };

  const used = rows.filter((r) => r.status !== 'rejected');
  const unused = rows.filter((r) => r.status === 'rejected');
  const q = query.trim().toLowerCase();
  const shown = (tab === 'used' ? used : unused).filter((r) => !q || r.canonical_name.toLowerCase().includes(q) || (r.summary ?? '').toLowerCase().includes(q));

  const refreshOn = (iso: string | null) => (iso ? new Date(Date.parse(iso) + AI_REFRESH_DAYS * 86400000).toLocaleDateString() : 'soon');

  return (
    <FlatList
      style={styles.page}
      contentContainerStyle={styles.list}
      data={shown}
      keyExtractor={(r) => r.id}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View style={{ gap: space.md }}>
          {aiOn === false && (
            <Notice tone="info">AI look-ups are off, so no new ingredients will be added here. Turn them on in Settings.</Notice>
          )}
          <Text style={type.small}>
            {`Ingredients the database didn't know, assessed by the AI from reputable sources it actually read. They are used straight away and checked again every ${AI_REFRESH_DAYS} days. If one looks wrong, stop using it and it shows as unknown again.`}
          </Text>
          {rows.length > 0 && (
            <>
              <Segmented value={tab} onChange={setTab} options={[{ value: 'used', label: `In use ${used.length}` }, { value: 'unused', label: `Not used ${unused.length}` }]} />
              {rows.length > 6 && <Input icon="search" value={query} onChangeText={setQuery} onClear={() => setQuery('')} placeholder="Search" autoCorrect={false} />}
            </>
          )}
        </View>
      }
      ListEmptyComponent={
        rows.length ? (
          <Empty icon={q ? 'search' : 'checkmark-circle-outline'} title={q ? 'Nothing matches' : tab === 'used' ? 'None in use' : 'Nothing switched off'} />
        ) : (
          <Empty icon="sparkles-outline" title="None yet">
            When a label has an ingredient the database doesn&apos;t know, the AI looks it up in the background and it appears here.
          </Empty>
        )
      }
      ListFooterComponent={aiOn === false && !rows.length ? <Button label="Open Settings" icon="settings-outline" kind="secondary" onPress={() => router.dismissTo('/settings')} /> : undefined}
      renderItem={({ item: r }) => (
        <Card onPress={() => router.push({ pathname: '/ingredient', params: { id: r.id } })} style={r.status === 'rejected' && { opacity: 0.75 }}>
          <View style={styles.titleRow}>
            <Text style={[type.h, { flex: 1 }]} numberOfLines={1}>{r.canonical_name}</Text>
            <Pill label="AI-assessed" icon="sparkles-outline" />
          </View>
          <Text style={type.small}>
            {[EVIDENCE[r.evidence_level] ?? r.evidence_level, r.flags ? `${r.flags} flag${r.flags === 1 ? '' : 's'}` : 'no flags', `${r.sources} source${r.sources === 1 ? '' : 's'}`].join(' · ')}
          </Text>
          {r.summary && <Text style={type.body} numberOfLines={3}>{r.summary}</Text>}
          <View style={styles.footer}>
            <Text style={[type.small, { flex: 1 }]}>
              {r.status === 'rejected' ? 'Not used: shows as unknown' : `Checked ${ago(r.assessed_at ?? undefined) ?? 'recently'} · next check ${refreshOn(r.assessed_at)}`}
            </Text>
            <Button label={r.status === 'rejected' ? 'Use again' : "Don't use"} kind="quiet" icon={r.status === 'rejected' ? 'refresh' : 'close-circle-outline'} onPress={() => toggle(r)} />
          </View>
        </Card>
      )}
    />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  list: { padding: space.lg, gap: space.md, paddingBottom: 48 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  footer: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: -space.sm },
});
