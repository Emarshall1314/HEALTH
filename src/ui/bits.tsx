// Small shared pieces for result-style screens.
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { bandFor } from '../engine/rubric';
import { colors } from './theme';

export const scoreColor = (score: number | null | undefined) => (score === null || score === undefined ? colors.unknown : colors.band[bandFor(score)]);

export function ConfidenceMeter({ value }: { value: number }) {
  return (
    <View style={styles.meterWrap} accessibilityLabel={`Confidence ${Math.round(value * 100)} percent`}>
      <View style={styles.meter}><View style={[styles.meterFill, { width: `${Math.round(value * 100)}%` }]} /></View>
      <Text style={styles.meterText}>Confidence {Math.round(value * 100)}%</Text>
    </View>
  );
}

export function SourceLink({ url, asOf, label = 'Source' }: { url?: string; asOf?: string; label?: string }) {
  if (!url) return null;
  let host = url;
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep raw */ }
  return (
    <Pressable onPress={() => Linking.openURL(url)} accessibilityRole="link">
      <Text style={styles.link}>{label}: {host}{asOf ? ` · as of ${asOf}` : ''} ↗</Text>
    </Pressable>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.h}>{title}</Text>
      {children}
    </View>
  );
}

export function ago(iso?: string): string | null {
  if (!iso) return null;
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days < 60 ? `${days} days ago` : `${Math.round(days / 30)} months ago`;
}

const styles = StyleSheet.create({
  meterWrap: { width: '100%', gap: 4, alignItems: 'center' },
  meter: { width: '100%', height: 6, borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden' },
  meterFill: { height: 6, backgroundColor: colors.primary },
  meterText: { color: colors.muted, fontSize: 13 },
  link: { color: colors.primary, fontSize: 13 },
  section: { gap: 6 },
  h: { fontSize: 15, fontWeight: '700', color: colors.text },
});
