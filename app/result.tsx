// Result: the scores, the one-line reason, how it fits your diets, the top concerns, and every
// ingredient in label order. Tap a score for how it was calculated, or an ingredient for a profile.
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { nameProduct, recordScan, recordUnknowns, saveProduct, updateScan, type ScanSnapshot } from '../src/data/db';
import type { DietFit } from '../src/engine/diet';
import { resolveInBackground, useResolving } from '../src/lookup/background';
import { getDraft, resetDraft, updateDraft } from '../src/state/draft';
import { ago, scoreColor, SourceLink } from '../src/ui/bits';
import { Button } from '../src/ui/Button';
import { backToScan, photoStep } from '../src/ui/nav';
import { IngredientSheet } from '../src/ui/IngredientSheet';
import { Card, GradeBadge, Input, Ionicons, Notice, Screen, ScoreRing, SectionTitle, type IconName } from '../src/ui/kit';
import { bandLabel, colors, displayName, radius, space, type, useShort } from '../src/ui/theme';
import { useAnalysis } from '../src/ui/useAnalysis';

const SOURCE_NAMES: Record<string, string> = { web: 'Found online', OFF: 'Open Food Facts', OBF: 'Open Beauty Facts', OPF: 'Open Products Facts', OPFF: 'Open Pet Food Facts' };

const VERDICT: Record<DietFit['verdict'], { icon: IconName; color: string; bg: string }> = {
  fits: { icon: 'checkmark-circle', color: colors.band.great, bg: colors.okSoft },
  mostly: { icon: 'checkmark-circle-outline', color: colors.band.good, bg: colors.okSoft },
  partly: { icon: 'remove-circle-outline', color: colors.warn, bg: colors.warnSoft },
  poor: { icon: 'close-circle-outline', color: colors.danger, bg: colors.dangerSoft },
  doesnt: { icon: 'close-circle', color: colors.danger, bg: colors.dangerSoft },
  check: { icon: 'help-circle', color: colors.warn, bg: colors.warnSoft },
  unknown: { icon: 'help-circle-outline', color: colors.muted, bg: colors.surfaceAlt },
};

export default function Result() {
  const { db, draft, useType, analysis: a, diets, dietFits } = useAnalysis();
  const lookingUp = useResolving();
  const [sheet, setSheet] = useState<string | null>(null);
  const [showAllNotes, setShowAllNotes] = useState(false);

  // Save: the product (label text wins over database text), the scan snapshot, and the unknowns.
  useEffect(() => {
    const d = getDraft();
    const snapshot: ScanSnapshot = {
      ...(d.barcode && { barcode: d.barcode }), method: d.method, ...(d.photoUri && { photoPath: d.photoUri }), name: d.name, brand: d.brand,
      ingredientsRaw: d.text, useType, source: d.source === 'web' || d.method === 'barcode' ? d.source : d.method, ...(d.source === 'web' && d.sourceUrl && { sourceUrl: d.sourceUrl }), nutriments: d.nutriments ?? null,
      foodCategory: d.foodCategory ?? null, ...(d.novaGroup !== undefined && { novaGroup: d.novaGroup }),
    };
    if (d.barcode) {
      saveProduct(db, {
        barcode: d.barcode, name: d.name ?? 'Unnamed product', ...(d.brand && { brand: d.brand }),
        productType: useType === 'ingested' ? 'food' : 'beauty', useType, ingredientsRaw: d.text,
        source: d.source === 'web' ? 'web' : d.method === 'barcode' ? (d.source ?? 'OFF') : d.method, ...(d.source === 'web' && d.sourceUrl && { sourceUrl: d.sourceUrl }), fetchedAt: d.fetchedAt ?? new Date().toISOString(),
        nutriments: d.nutriments ?? null, foodCategory: d.foodCategory ?? null, ...(d.novaGroup !== undefined && { novaGroup: d.novaGroup }),
      });
    }
    if (d.scanId === undefined) {
      updateDraft({ scanId: recordScan(db, snapshot) });
      recordUnknowns(db, a.ingredients.unknowns);
      if (a.ingredients.unknowns.length) resolveInBackground(db);
    } else {
      updateScan(db, d.scanId, snapshot);
    }
  }, [db, useType, a]);

  const s = a.ingredients;
  const isFood = useType === 'ingested';
  const leaves = s.items.filter((i) => !i.isParent);
  const web = draft.source === 'web';
  const crowd = draft.method === 'barcode' || web;
  // A barcode that isn't in the open databases, with the list you photographed for it earlier.
  const ownPhoto = draft.method === 'barcode' && draft.source === 'label photo';
  const hasName = !!draft.name && draft.name !== 'Unnamed product';
  const [naming, setNaming] = useState(false);
  const [nameText, setNameText] = useState('');
  const saveName = () => {
    const n = nameText.trim();
    if (!n) return;
    updateDraft({ name: n });
    nameProduct(db, n, { barcode: draft.barcode, scanId: getDraft().scanId });
    setNaming(false);
  };
  const webHost = web && draft.sourceUrl ? draft.sourceUrl.replace(/^https?:\/\/(www\.)?/, '').split('/')[0] : null;
  const notes = showAllNotes ? s.bannedElsewhere : s.bannedElsewhere.slice(0, 2);
  const sheetScore = leaves.find((l) => l.score?.ingredientId === sheet)?.score;

  return (
    <Screen>
      {/* What was scanned */}
      <View style={{ gap: 2 }}>
        <Text style={type.title}>{hasName ? displayName(draft.name!) : useType === 'ingested' ? 'Food product' : 'Personal-care product'}</Text>
        <Text style={type.small}>
          {[draft.brand, useShort[useType], ownPhoto ? `From your label photo, saved ${ago(draft.fetchedAt) ?? 'earlier'}` : crowd ? `${web ? `List found online${webHost ? ` (${webHost})` : ''}` : SOURCE_NAMES[draft.source ?? 'OFF'] ?? draft.source}${draft.fetchedAt ? `, fetched ${ago(draft.fetchedAt)}` : ''}` : draft.method === 'label photo' ? 'From your label photo' : 'Typed in'].filter(Boolean).join(' · ')}
        </Text>
        {!hasName && !naming && (
          <Pressable onPress={() => setNaming(true)} hitSlop={8} accessibilityRole="button"><Text style={styles.how}>Add a name</Text></Pressable>
        )}
        {naming && (
          <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', marginTop: space.xs }}>
            <Input style={{ flex: 1 }} value={nameText} onChangeText={setNameText} placeholder="e.g. Bulgogi marinade" autoFocus returnKeyType="done" onSubmitEditing={saveName} />
            <Pressable onPress={saveName} hitSlop={8} accessibilityRole="button"><Text style={styles.how}>Save</Text></Pressable>
          </View>
        )}
      </View>

      {ownPhoto && (
        <Notice tone="info" icon="camera-outline">
          {`This barcode isn't in Open Food Facts or Open Beauty Facts. The ingredients are from a label photo you took ${ago(draft.fetchedAt) ?? 'earlier'} and saved with it. Not this product, or badly read? Photograph the list again and it's replaced.`}
        </Notice>
      )}
      {ownPhoto && <Button label="Photograph the list again" kind="secondary" icon="camera-outline" onPress={() => photoStep('label')} />}

      {web && (
        <Notice tone="warn" icon="globe-outline">
          {`This ingredient list wasn't read from your product: it was found online${webHost ? ` at ${webHost}` : ''}. Formulas change and shades differ, so if you have the box or leaflet, photograph its list to be sure.`}
        </Notice>
      )}
      {web && draft.sourceUrl && <SourceLink url={draft.sourceUrl} label="Where the list came from" />}

      {s.alerts.map((al) => <Notice key={al} tone="danger" icon="warning">{al}</Notice>)}

      {/* Scores, side by side, never combined */}
      <View style={styles.scores}>
        <Card style={[styles.scoreCard, s.incomplete && { opacity: 0.6 }]} onPress={() => router.push({ pathname: '/explain', params: { kind: 'ingredients' } })}>
          <Text style={type.label}>Ingredients</Text>
          <ScoreRing score={s.score} color={scoreColor(s.score)} label="Ingredient score" />
          <Text style={[styles.band, { color: scoreColor(s.score) }]}>{s.band ? bandLabel[s.band] : 'Unknown'}{s.incomplete ? ' · Incomplete' : ''}</Text>
          <Confidence value={s.confidence} />
          <Text style={styles.how}>How? ›</Text>
        </Card>
        {isFood && (
          <Card style={styles.scoreCard} onPress={a.nutrition ? () => router.push({ pathname: '/explain', params: { kind: 'nutrition' } }) : () => photoStep('nutrition')}>
            <Text style={type.label}>Nutrition</Text>
            {a.nutrition ? (
              <>
                <ScoreRing score={a.nutrition.score} color={colors.band[a.nutrition.band]} label="Nutrition score" />
                <View style={styles.gradeRow}><Text style={type.small}>Nutri-Score</Text><GradeBadge grade={a.nutrition.grade} /></View>
              </>
            ) : (
              <>
                <View style={styles.emptyRing}><Ionicons name="camera-outline" size={28} color={colors.faint} /></View>
                <Text style={[type.small, { textAlign: 'center' }]}>No nutrition data.{'\n'}Tap to photograph the panel</Text>
                <Pressable onPress={() => { updateDraft({ nutritionOcr: undefined }); router.push('/nutrition'); }} hitSlop={8} accessibilityRole="button"><Text style={styles.how}>or type the values ›</Text></Pressable>
              </>
            )}
            {draft.novaGroup !== undefined && <Text style={styles.nova}>NOVA {draft.novaGroup} of 4</Text>}
            {a.nutrition && (
              <View style={styles.gradeRow}>
                <Text style={styles.how}>How? ›</Text>
                <Pressable onPress={() => { updateDraft({ nutritionOcr: undefined }); router.push('/nutrition'); }} hitSlop={8} accessibilityRole="button" accessibilityLabel="Edit the nutrition values"><Text style={styles.how}>Edit</Text></Pressable>
              </View>
            )}
          </Card>
        )}
      </View>

      <Text style={[type.body, { fontWeight: '600' }]}>{s.headline}</Text>

      {s.kitchen && s.kitchen.kitchen.length + s.kitchen.unfamiliar.length > 0 && (
        <View style={styles.kitchenRow}>
          <Ionicons name={s.kitchen.unfamiliar.length ? 'flask-outline' : 'restaurant-outline'} size={18} color={s.kitchen.unfamiliar.length ? colors.warn : colors.band.great} />
          <Text style={[type.small, { flex: 1, color: colors.text }]}>
            {(s.kitchen.unfamiliar.length
              ? `${s.kitchen.kitchen.length} of ${s.kitchen.kitchen.length + s.kitchen.unfamiliar.length} ingredients are things you'd cook with. Not kitchen ingredients: ${s.kitchen.unfamiliar.map(displayName).join(', ')}.`
              : `All ${s.kitchen.kitchen.length} ingredients are things you'd cook with.`)
              + (s.kitchen.nutrients.length ? ` The ${s.kitchen.nutrients.length} added vitamin${s.kitchen.nutrients.length === 1 ? '' : 's'} and mineral${s.kitchen.nutrients.length === 1 ? '' : 's'} aren't counted either way.` : '')
              + (s.kitchen.unknown.length ? ` ${s.kitchen.unknown.length} not recognised yet.` : '')}
          </Text>
        </View>
      )}

      {/* Personal care: what the product is made of, beyond hazard listings */}
      {s.cosmetic && (s.cosmetic.allergens.length + s.cosmetic.fragrance.length + s.cosmetic.classed.length + s.cosmetic.bannedOtherUse.length > 0) && (
        <View style={styles.kitchenRow}>
          <Ionicons name="flask-outline" size={18} color={colors.warn} />
          <View style={{ flex: 1, gap: 4 }}>
            {s.cosmetic.allergens.length > 0 && <Text style={[type.small, { color: colors.text }]}>{`${s.cosmetic.allergens.length} fragrance allergen${s.cosmetic.allergens.length === 1 ? '' : 's'} (EU-labelled): ${s.cosmetic.allergens.join(', ')}.`}</Text>}
            {s.cosmetic.fragrance.length > 0 && <Text style={[type.small, { color: colors.text }]}>Undisclosed fragrance: the label doesn&apos;t say what&apos;s in it.</Text>}
            {s.cosmetic.classed.length > 0 && <Text style={[type.small, { color: colors.text }]}>{`Ingredients with known drawbacks: ${s.cosmetic.classed.join(', ')}.`}</Text>}
            {s.cosmetic.bannedOtherUse.length > 0 && <Text style={[type.small, { color: colors.text }]}>{`Banned for another use (see the notes below): ${s.cosmetic.bannedOtherUse.join(', ')}. Counts against the score a little.`}</Text>}
            <Text style={type.small}>Tap an ingredient to see why.</Text>
          </View>
        </View>
      )}

      {/* Diets */}
      {isFood && dietFits.length > 0 && (
        <View style={{ gap: space.sm }}>
          <SectionTitle>Your diet{dietFits.length > 1 ? 's' : ''}</SectionTitle>
          {dietFits.map((f) => {
            const v = VERDICT[f.verdict];
            return (
              <View key={f.dietId} style={[styles.diet, { backgroundColor: v.bg }]}>
                <Ionicons name={v.icon} size={22} color={v.color} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={type.h}>{f.label}: <Text style={{ color: v.color }}>{f.verdictLabel}{f.score !== undefined ? ` (${f.score})` : ''}</Text></Text>
                  {f.reasons.slice(0, 3).map((r) => <Text key={r} style={type.small}>{r}</Text>)}
                </View>
              </View>
            );
          })}
        </View>
      )}
      {isFood && diets.length === 0 && (
        <Pressable onPress={() => router.push('/settings')} style={styles.dietPrompt}>
          <Ionicons name="restaurant-outline" size={18} color={colors.primary} />
          <Text style={[type.small, { color: colors.primary, flex: 1 }]}>Pick your diet in Settings to see how foods fit it</Text>
        </Pressable>
      )}

      {/* Concerns */}
      {s.topConcerns.length > 0 && (
        <View style={{ gap: space.sm }}>
          <SectionTitle>Top concerns</SectionTitle>
          <Card>
            {s.topConcerns.map((c) => {
              const id = leaves.find((l) => l.score?.name === c.ingredient)?.score?.ingredientId;
              return (
                <Pressable key={c.ingredient} onPress={() => id && setSheet(id)} style={styles.concernRow}>
                  <Ionicons name="alert-circle" size={18} color={c.concern.severity === 'critical' || c.concern.severity === 'high' ? colors.danger : colors.warn} />
                  <Text style={[type.body, { flex: 1 }]}><Text style={{ fontWeight: '700' }}>{displayName(c.ingredient)}</Text>: {c.concern.label}</Text>
                  <Ionicons name="chevron-forward" size={16} color={colors.faint} />
                </Pressable>
              );
            })}
          </Card>
        </View>
      )}

      {/* Ingredients */}
      <View style={{ gap: space.sm }}>
        <SectionTitle>Ingredients</SectionTitle>
        <View style={styles.chips}>
          {leaves.map((i, idx) => (
            <Pressable
              // Keyed on whether it's known: Android keeps a dashed border when only the style changes.
              key={`${idx}-${i.score ? 'k' : 'u'}`}
              onPress={() => i.score && setSheet(i.score.ingredientId)}
              style={[styles.chip, { borderColor: scoreColor(i.score?.score) }, !i.score && styles.chipUnknown]}
            >
              {s.kitchen?.unfamiliar.includes(i.score?.name ?? i.name)
                ? <Ionicons name="flask-outline" size={13} color={colors.warn} />
                : <View style={[styles.dot, { backgroundColor: scoreColor(i.score?.score) }]} />}
              <Text style={[styles.chipText, !i.score && { color: colors.muted }]}>{i.match.item.shade ? '± ' : ''}{displayName(i.score ? i.score.name : i.name)}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={type.small}>
          {lookingUp && s.unknowns.length > 0 ? `Looking up ${s.unknowns.length} unknown ingredient${s.unknowns.length === 1 ? '' : 's'} online…` : `Tap an ingredient for what it is and where it comes from. ${isFood ? 'Flask = not a kitchen ingredient. ' : ''}${leaves.some((l) => l.match.item.shade) ? '± = only in some shades. ' : ''}Grey = unknown (not "safe").`}
        </Text>
        {a.parsed.mayContain.length > 0 && <Text style={type.small}>May contain (not scored): {a.parsed.mayContain.join(', ')}</Text>}
      </View>

      {/* Banned elsewhere */}
      {s.bannedElsewhere.length > 0 && (
        <View style={{ gap: space.sm }}>
          <SectionTitle right={s.bannedElsewhere.length > 2 ? <Pressable onPress={() => setShowAllNotes((v) => !v)}><Text style={styles.how}>{showAllNotes ? 'Show less' : `Show all ${s.bannedElsewhere.length}`}</Text></Pressable> : undefined}>
            Banned or restricted elsewhere
          </SectionTitle>
          {notes.map((n) => (
            <Card key={`${n.ingredientId}${n.market}${n.use}${n.status}`}>
              <Text style={type.body}>{n.text}</Text>
              <Text style={type.small}>{n.reason}{n.coversThisUse ? '' : ' (a different use from this product)'}</Text>
              <SourceLink url={n.source_url} asOf={n.as_of} />
            </Card>
          ))}
        </View>
      )}

      {/* Actions */}
      <View style={{ gap: space.sm }}>
        {crowd && <Button label="Check against the label" kind="secondary" icon="document-text-outline" onPress={() => photoStep('label')} />}
        <Button label="Edit text or product type" kind="secondary" icon="create-outline" onPress={() => router.push('/review')} />
        <Button label="Scan another" icon="scan-outline" onPress={() => { resetDraft(); backToScan(); }} />
      </View>
      <Text style={styles.disclaimer}>A decision aid for personal use, not medical advice. A hazard listing says something can cause harm, not that it does at the amount in this product.</Text>

      <IngredientSheet id={sheet} score={sheetScore} useType={useType} onClose={() => setSheet(null)} />
    </Screen>
  );
}

function Confidence({ value }: { value: number }) {
  return (
    <View style={{ width: '100%', gap: 3, alignItems: 'center' }} accessibilityLabel={`Confidence ${Math.round(value * 100)} percent`}>
      <View style={styles.meter}><View style={[styles.meterFill, { width: `${Math.round(value * 100)}%` }]} /></View>
      <Text style={type.small}>Confidence {Math.round(value * 100)}%</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scores: { flexDirection: 'row', gap: space.md },
  scoreCard: { flex: 1, minWidth: 0, alignItems: 'center', gap: space.sm, paddingHorizontal: space.md },
  band: { fontWeight: '700', fontSize: 15 },
  gradeRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  how: { color: colors.primary, fontSize: 13, fontWeight: '600' },
  emptyRing: { width: 96, height: 96, borderRadius: 48, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  nova: { fontSize: 12, color: colors.text, borderWidth: 1, borderColor: colors.line, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  meter: { width: '90%', height: 5, borderRadius: 3, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  meterFill: { height: 5, backgroundColor: colors.primary },
  diet: { flexDirection: 'row', gap: space.md, padding: space.md, borderRadius: radius.md, alignItems: 'flex-start' },
  kitchenRow: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', backgroundColor: colors.surface, borderRadius: radius.md, padding: space.md },
  dietPrompt: { flexDirection: 'row', gap: space.sm, alignItems: 'center', padding: space.md, borderRadius: radius.md, backgroundColor: colors.primarySoft },
  concernRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 11, paddingVertical: 6, backgroundColor: colors.surface },
  chipUnknown: { borderStyle: 'dashed', backgroundColor: colors.surfaceAlt },
  dot: { width: 8, height: 8, borderRadius: 4 },
  chipText: { color: colors.text, fontSize: 14 },
  disclaimer: { ...type.small, fontSize: 12 },
});
