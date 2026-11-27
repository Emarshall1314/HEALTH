// Settings: home market and the AI provider (any provider; key kept in secure storage).
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { getPrefs, getSetting, setHomeMarket } from '../src/data/db';
import type { Market } from '../src/engine/types';
import { exportTable } from '../src/data/exportCsv';
import { activeRubric } from '../src/data/rubricStore';
import { UPDATE_PUBLIC_KEY } from '../src/data/updateKey';
import { checkUpdatesInBackground, resolveInBackground } from '../src/lookup/background';
import { AI_REFRESH_DAYS } from '../src/lookup/config';
import { PROVIDERS, askProvider } from '../src/lookup/llm/providers';
import { activeLlmConfig, forgetKey, loadLlmSettings, saveLlmSettings, type LlmSettings } from '../src/lookup/llm/settings';
import type { ProviderId } from '../src/lookup/llm/types';
import { validateEvidence } from '../src/lookup/llm/validate';
import { bumpDataVersion } from '../src/state/dataVersion';
import { Button } from '../src/ui/Button';
import { AvoidSettings } from '../src/ui/AvoidSettings';
import { Section } from '../src/ui/bits';
import { colors } from '../src/ui/theme';

const MARKETS: [Market, string][] = [['CA', 'Canada'], ['US', 'United States'], ['US-CA', 'California'], ['EU', 'European Union'], ['UK', 'United Kingdom'], ['AU/NZ', 'Australia / New Zealand'], ['JP', 'Japan']];

export default function Settings() {
  const db = useSQLiteContext();
  const [market, setMarket] = useState<Market>(() => getPrefs(db).homeMarket);
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<ProviderId>('anthropic');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [updateStatus, setUpdateStatus] = useState('');

  const checkNow = async () => {
    setUpdateStatus('…');
    const r = await checkUpdatesInBackground(db, true);
    setUpdateStatus(
      !r ? 'A check is already running.'
        : r.status === 'updated' ? `Updated to ${r.to}.`
        : r.status === 'up-to-date' ? 'Up to date.'
        : r.status === 'no-path' ? `No update path from ${r.from} to ${r.latest}; reinstall the latest app.`
        : r.status === 'error' ? `Couldn't update: ${r.message}`
        : 'Not set up.',
    );
  };

  const apply = (s: LlmSettings, p?: ProviderId) => {
    const prov = p ?? s.provider;
    setEnabled(s.enabled);
    setProvider(prov);
    setModel(getSetting(db, `llm_model_${prov}`) ?? PROVIDERS[prov].defaultModel);
    setBaseUrl(s.baseUrl);
    if (!p) setHasKey(s.hasKey);
  };
  const load = (p?: ProviderId) => loadLlmSettings(db).then((s) => apply(s, p));
  useEffect(() => {
    let alive = true;
    loadLlmSettings(db).then((s) => { if (alive) apply(s); });
    return () => { alive = false; };
  }, [db]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = PROVIDERS[provider];
  const needsKey = provider !== 'openai-compatible';

  const save = async () => {
    await saveLlmSettings(db, { enabled, provider, model, baseUrl, apiKey: apiKey || undefined });
    if (apiKey) setHasKey(true);
    setApiKey('');
    setStatus('Saved.');
    if (enabled) resolveInBackground(db);
  };

  const test = async () => {
    // Saves first, so the test uses exactly what will be used for real lookups.
    setBusy(true);
    setStatus('');
    try {
      await saveLlmSettings(db, { enabled, provider, model, baseUrl, apiKey: apiKey || undefined });
      if (apiKey) { setHasKey(true); setApiKey(''); }
      const cfg = await activeLlmConfig(db);
      if (!cfg) throw new Error(enabled ? 'Add a model name and API key first.' : 'Turn the AI on first.');
      const ans = await askProvider(cfg, {
        name: 'Glycerin', context: p.searches ? [] : [{ url: 'https://pubchem.ncbi.nlm.nih.gov/compound/753', text: 'Glycerol (glycerin), CAS 56-81-5: a simple polyol used as a humectant in foods and cosmetics.' }],
      });
      const v = validateEvidence(ans);
      setStatus(`Works. Evidence: ${v.evidence.evidence_level}; ${v.sources.length} reputable source(s); ${v.dropped.length} flag(s) dropped${v.dropped.length ? ` (${v.dropped.map((d) => d.why).join('; ')})` : ''}.\n"${v.evidence.summary}"`);
    } catch (e) {
      setStatus(`Didn't work: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Section title="Where you live">
        <Text style={styles.small}>Bans here count as critical; bans elsewhere are heavy downgrades and shown as notes.</Text>
        <View style={styles.chips}>
          {MARKETS.map(([m, label]) => (
            <Pressable key={m} onPress={() => { setHomeMarket(db, m); setMarket(m); bumpDataVersion(); }} style={[styles.chip, market === m && styles.chipOn]}>
              <Text style={[styles.chipText, market === m && styles.chipTextOn]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </Section>

      <Section title="AI for unknown ingredients">
        <Text style={styles.small}>
          {`When an ingredient isn't in the database, the app first looks it up in public databases. If you add an AI, it then gathers evidence with sources. The AI never sets scores: the app's fixed rules do. Only flags citing a reputable source it actually read are kept, and answers are reused for ${AI_REFRESH_DAYS} days before being checked again. You pay your AI provider for each lookup.`}
        </Text>
        <View style={styles.row}>
          <Text style={styles.body}>Use AI</Text>
          <Switch value={enabled} onValueChange={setEnabled} />
        </View>
        <Text style={styles.label}>Provider</Text>
        <View style={styles.chips}>
          {(Object.keys(PROVIDERS) as ProviderId[]).map((id) => (
            <Pressable key={id} onPress={() => load(id)} style={[styles.chip, provider === id && styles.chipOn]}>
              <Text style={[styles.chipText, provider === id && styles.chipTextOn]}>{PROVIDERS[id].label}</Text>
            </Pressable>
          ))}
        </View>
        {!p.searches && (
          <Text style={styles.note}>{"This kind of service usually can't search the web, so the app gives it reference pages it looked up itself, and it may only cite those."}</Text>
        )}
        <Text style={styles.label}>Model</Text>
        <TextInput style={styles.input} value={model} onChangeText={setModel} placeholder={p.modelHint} placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} />
        {provider === 'openai-compatible' && (
          <>
            <Text style={styles.label}>Base URL</Text>
            <TextInput style={styles.input} value={baseUrl} onChangeText={setBaseUrl} placeholder="e.g. https://openrouter.ai/api/v1" placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
          </>
        )}
        <Text style={styles.label}>API key{needsKey ? '' : ' (if your service needs one)'}</Text>
        <TextInput style={styles.input} value={apiKey} onChangeText={setApiKey} placeholder={hasKey ? 'Saved. Type to replace it.' : 'Paste your key'} placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} secureTextEntry />
        <Text style={styles.small}>{"Stored in your phone's secure storage, sent only to the provider you chose."}</Text>
        <View style={styles.buttons}>
          <View style={styles.flex}><Button label="Save" onPress={save} /></View>
          <View style={styles.flex}><Button label={busy ? 'Testing…' : 'Test'} kind="secondary" onPress={test} disabled={busy} /></View>
        </View>
        {busy && <ActivityIndicator />}
        {!!status && <Text style={styles.status}>{status}</Text>}
        {hasKey && <Button label="Forget this provider's key" kind="secondary" onPress={async () => { await forgetKey(provider); setHasKey(false); setStatus('Key removed.'); }} />}
      </Section>

      <AvoidSettings />

      <Section title="Database">
        <Text style={styles.small}>
          Ingredient data {db.getFirstSync<{ value: string }>("SELECT value FROM meta WHERE key = 'seed_version'")?.value ?? 'unknown'} · scoring rules {activeRubric(db).version}
        </Text>
        <Text style={styles.small}>
          {UPDATE_PUBLIC_KEY ? 'Updates are checked once a day. New rules re-score everything, including history.' : 'Online database updates are not set up yet (no signing key). New data still arrives with app updates.'}
        </Text>
        {!!UPDATE_PUBLIC_KEY && <Button label={updateStatus === '…' ? 'Checking…' : 'Check for updates now'} kind="secondary" onPress={checkNow} />}
        {!!updateStatus && updateStatus !== '…' && <Text style={styles.status}>{updateStatus}</Text>}
        <Pressable onPress={() => router.push('/ai-entries')}><Text style={styles.link}>AI-assessed ingredients ›</Text></Pressable>
        <Text style={styles.label}>Export as CSV</Text>
        <View style={styles.chips}>
          {(['scans', 'ingredients', 'flags', 'market_status'] as const).map((t) => (
            <Pressable key={t} style={styles.chip} onPress={() => exportTable(db, t).catch((e) => setUpdateStatus(`Export failed: ${(e as Error).message}`))}>
              <Text style={styles.chipText}>{t === 'scans' ? 'My scans' : t === 'market_status' ? 'Market status' : t[0].toUpperCase() + t.slice(1)}</Text>
            </Pressable>
          ))}
        </View>
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 20, paddingBottom: 40 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  note: { color: colors.band.caution, fontSize: 13 },
  body: { color: colors.text, fontSize: 16 },
  label: { color: colors.muted, marginTop: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  chipOn: { borderColor: colors.accent, borderWidth: 2 },
  chipText: { color: colors.text },
  chipTextOn: { fontWeight: '700' },
  input: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 10, fontSize: 16, color: colors.text },
  buttons: { flexDirection: 'row', gap: 10 },
  flex: { flex: 1 },
  status: { color: colors.text, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 10 },
  link: { color: colors.accent, fontSize: 16 },
});
