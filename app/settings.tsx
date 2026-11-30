// Settings: diets, things to always flag, where you live, the AI provider (any; key kept in secure storage), data.
import { router, usePreventRemove } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Switch, Text, View } from 'react-native';

import { getDiets, getPrefs, getSetting, setDiets, setHomeMarket } from '../src/data/db';
import { dietList } from '../src/engine/diet';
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
import { aiReadsLabels, hasVisionKey, saveVisionKey, setAiReadsLabels } from '../src/scan/backup';
import { Card, Input, Pill, Row, Screen, SectionTitle } from '../src/ui/kit';
import { colors, radius, space, type } from '../src/ui/theme';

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
  // AI settings only take effect when saved: ask before leaving with unsaved changes (Android back included).
  const [dirty, setDirty] = useState(false);
  const edit = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); };
  const [updateStatus, setUpdateStatus] = useState('');
  const [visionKey, setVisionKey] = useState('');
  const [hasVision, setHasVision] = useState(false);
  const [visionStatus, setVisionStatus] = useState('');
  const [aiReads, setAiReads] = useState(() => aiReadsLabels(db));
  useEffect(() => { hasVisionKey().then(setHasVision).catch(() => {}); }, []);
  const [diets, setDietsState] = useState<string[]>(() => getDiets(db));
  const toggleDiet = (id: string) => {
    const next = diets.includes(id) ? diets.filter((d) => d !== id) : [...diets, id];
    setDiets(db, next);
    setDietsState(next);
    bumpDataVersion();
  };
  const dietGroups = [...new Set(dietList().map((d) => d.group))];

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
    setDirty(false);
    if (enabled) resolveInBackground(db);
  };

  usePreventRemove(dirty, ({ repeat }) => {
    Alert.alert('Save the AI settings?', "You changed them but didn't save.", [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => { setDirty(false); repeat(); } },
      { text: 'Save', onPress: () => { save().then(repeat).catch(() => {}); } }, // save() clears dirty
    ]);
  });

  const test = async () => {
    // Saves first, so the test uses exactly what will be used for real lookups.
    setBusy(true);
    setStatus('');
    try {
      await saveLlmSettings(db, { enabled, provider, model, baseUrl, apiKey: apiKey || undefined });
      if (apiKey) { setHasKey(true); setApiKey(''); }
      setDirty(false);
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
    <Screen>
      <View style={{ gap: space.sm }}>
        <SectionTitle>Your diet</SectionTitle>
        <Card>
          <Text style={type.small}>Pick any that you follow. Every food then shows how well it fits.</Text>
          {dietGroups.map((g) => (
            <View key={g} style={{ gap: 6 }}>
              <Text style={[type.small, { fontWeight: '600', color: colors.text }]}>{g}</Text>
              <View style={styles.pills}>
                {dietList().filter((d) => d.group === g).map((d) => <Pill key={d.id} label={d.label} selected={diets.includes(d.id)} onPress={() => toggleDiet(d.id)} />)}
              </View>
            </View>
          ))}
        </Card>
      </View>

      <AvoidSettings />

      <View style={{ gap: space.sm }}>
        <SectionTitle>Where you live</SectionTitle>
        <Card>
          <Text style={type.small}>Bans here count as critical; bans elsewhere are heavy downgrades and shown as notes.</Text>
          <View style={styles.pills}>
            {MARKETS.map(([m, label]) => (
              <Pill key={m} label={label} selected={market === m} onPress={() => { setHomeMarket(db, m); setMarket(m); bumpDataVersion(); }} />
            ))}
          </View>
        </Card>
      </View>

      <View style={{ gap: space.sm }}>
        <SectionTitle>AI for unknown ingredients</SectionTitle>
        <Card>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={type.h}>Use an AI</Text>
              <Text style={type.small}>{`Fills gaps with cited sources and writes ingredient profiles. It never sets scores. Answers are kept for ${AI_REFRESH_DAYS} days. Your provider charges per lookup.`}</Text>
            </View>
            <Switch value={enabled} onValueChange={edit(setEnabled)} />
          </View>
          <Text style={styles.fieldLabel}>Provider</Text>
          <View style={styles.pills}>
            {(Object.keys(PROVIDERS) as ProviderId[]).map((id) => (
              <Pill key={id} label={PROVIDERS[id].label} selected={provider === id} onPress={() => { load(id); setDirty(true); }} />
            ))}
          </View>
          {!p.searches && <Text style={[type.small, { color: colors.warn }]}>{"This kind of service usually can't search the web, so the app gives it reference pages it looked up itself, and it may only cite those."}</Text>}
          <Text style={styles.fieldLabel}>Model</Text>
          <Input style={styles.input} value={model} onChangeText={edit(setModel)} placeholder={p.modelHint} autoCapitalize="none" autoCorrect={false} />
          {provider === 'openai-compatible' && (
            <>
              <Text style={styles.fieldLabel}>Base URL</Text>
              <Input style={styles.input} value={baseUrl} onChangeText={edit(setBaseUrl)} placeholder="e.g. https://openrouter.ai/api/v1" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
            </>
          )}
          <Text style={styles.fieldLabel}>API key{needsKey ? '' : ' (if your service needs one)'}</Text>
          <Input style={styles.input} value={apiKey} onChangeText={edit(setApiKey)} placeholder={hasKey ? 'Saved. Type to replace it.' : 'Paste your key'} autoCapitalize="none" autoCorrect={false} secureTextEntry />
          <Text style={type.small}>{"Kept in your phone's secure storage and sent only to the provider you chose."}</Text>
          <View style={styles.buttons}>
            <View style={{ flex: 1 }}><Button label="Save" icon="save-outline" onPress={save} /></View>
            <View style={{ flex: 1 }}><Button label={busy ? 'Testing…' : 'Test'} kind="secondary" icon="flask-outline" onPress={test} disabled={busy} /></View>
          </View>
          {busy && <ActivityIndicator />}
          {!!status && <Text style={styles.status}>{status}</Text>}
          {hasKey && <Button label="Forget this provider's key" kind="quiet" onPress={async () => { await forgetKey(provider); setHasKey(false); setStatus('Key removed.'); }} />}
        </Card>
      </View>

      <View style={{ gap: space.sm }}>
        <SectionTitle>Backup label reader</SectionTitle>
        <Card>
          <Text style={type.small}>{"When the phone can't read a label well (coloured, shiny or curved print, tiny text), the photo of the list is read again by Google Cloud Vision or your AI, and whichever reading recognises more ingredients is used."}</Text>
          <Text style={styles.fieldLabel}>Google Cloud Vision API key</Text>
          <Input style={styles.input} value={visionKey} onChangeText={setVisionKey} placeholder={hasVision ? 'Saved. Type to replace it.' : 'Paste your Cloud Vision key'} autoCapitalize="none" autoCorrect={false} secureTextEntry />
          <Text style={type.small}>{"A key for the Cloud Vision API from Google Cloud. The first 1,000 photos a month are free. Kept in your phone's secure storage and sent only to Google."}</Text>
          <View style={styles.buttons}>
            <View style={{ flex: 1 }}><Button label="Save key" icon="save-outline" disabled={!visionKey.trim()} onPress={async () => { await saveVisionKey(visionKey); setVisionKey(''); setHasVision(true); setVisionStatus('Saved.'); }} /></View>
            {hasVision && <View style={{ flex: 1 }}><Button label="Forget key" kind="secondary" onPress={async () => { await saveVisionKey(null); setHasVision(false); setVisionStatus('Key removed.'); }} /></View>}
          </View>
          {!!visionStatus && <Text style={styles.status}>{visionStatus}</Text>}
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Text style={type.h}>Let the AI read labels too</Text>
              <Text style={type.small}>{enabled ? 'Uses the AI set up above. Your provider charges per photo.' : 'Needs the AI above to be on.'}</Text>
            </View>
            <Switch value={aiReads} onValueChange={(v) => { setAiReads(v); setAiReadsLabels(db, v); }} />
          </View>
        </Card>
      </View>

      <View style={{ gap: space.sm }}>
        <SectionTitle>Data</SectionTitle>
        <Card>
          <Row icon="sparkles-outline" title="AI-assessed ingredients" onPress={() => router.push('/ai-entries')} />
          <Row icon="server-outline" title="Ingredient database" subtitle={`Version ${db.getFirstSync<{ value: string }>("SELECT value FROM meta WHERE key = 'seed_version'")?.value ?? 'unknown'} · scoring rules ${activeRubric(db).version}`} />
          <Text style={type.small}>
            {UPDATE_PUBLIC_KEY ? 'Updates are checked once a day. New rules re-score everything, including history.' : 'Online database updates are not set up yet. New data arrives with app updates.'}
          </Text>
          {!!UPDATE_PUBLIC_KEY && <Button label={updateStatus === '…' ? 'Checking…' : 'Check for updates now'} kind="secondary" onPress={checkNow} />}
          {!!updateStatus && updateStatus !== '…' && <Text style={styles.status}>{updateStatus}</Text>}
          <Text style={styles.fieldLabel}>Export as CSV</Text>
          <View style={styles.pills}>
            {(['scans', 'ingredients', 'flags', 'market_status'] as const).map((t) => (
              <Pill key={t} icon="download-outline" label={t === 'scans' ? 'My scans' : t === 'market_status' ? 'Market status' : t[0].toUpperCase() + t.slice(1)}
                onPress={() => exportTable(db, t).catch((e) => setUpdateStatus(`Export failed: ${(e as Error).message}`))} />
            ))}
          </View>
        </Card>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  fieldLabel: { ...type.small, fontWeight: '600', color: colors.text, marginTop: space.xs },
  input: { backgroundColor: colors.bg },
  buttons: { flexDirection: 'row', gap: space.md, marginTop: space.xs },
  status: { ...type.body, backgroundColor: colors.bg, borderRadius: radius.sm, padding: space.md },
});
