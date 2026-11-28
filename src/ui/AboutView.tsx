import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import type { About } from '../lookup/about';
import { Ionicons, type IconName } from './kit';
import { colors, radius, space, type } from './theme';

/** What it is, where it comes from, how long it's been used, how it's made, with sources. */
export function AboutView({ about, loading }: { about: About | null; loading: boolean }) {
  return (
    <View style={{ gap: space.sm }}>
      <Fact icon="information-circle-outline" title="What it is" text={about?.summary} />
      <Fact icon="leaf-outline" title="Where it comes from" text={about?.origin} />
      <Fact icon="time-outline" title="How long it's been used" text={about?.history} />
      <Fact icon="construct-outline" title="How it's made" text={about?.manufacturing} />
      {loading && <View style={styles.loading}><ActivityIndicator size="small" /><Text style={type.small}>Looking it up…</Text></View>}
      {!loading && about && !about.origin && !about.manufacturing && (
        <Text style={type.small}>{about.provider === 'database' ? 'Connect to the internet to load a profile.' : 'Add an AI in Settings to fill in where it comes from and how it is made.'}</Text>
      )}
      {!!about?.sources.length && about.sources.map((s) => (
        <Pressable key={s.url} onPress={() => Linking.openURL(s.url)} accessibilityRole="link">
          <Text style={styles.link}>Source: {s.label} ↗</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Fact({ icon, title, text }: { icon: IconName; title: string; text?: string | null }) {
  if (!text) return null;
  return (
    <View style={styles.fact}>
      <Ionicons name={icon} size={20} color={colors.primary} style={{ marginTop: 2 }} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={type.h}>{title}</Text>
        <Text style={type.body}>{text}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fact: { flexDirection: 'row', gap: space.md, backgroundColor: colors.surface, padding: space.md, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  loading: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  link: { color: colors.primary, fontSize: 14 },
});
