// Shared building blocks so every screen looks the same.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import { colors, radius, space, type } from './theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export { Ionicons };

export function Screen({ children, padded = true }: { children: ReactNode; padded?: boolean }) {
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={[padded && { padding: space.lg, gap: space.lg, paddingBottom: 48 }]} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

export function Card({ children, style, onPress, tone }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; tone?: 'danger' | 'warn' | 'ok' | 'primary' }) {
  const toneStyle = tone === 'danger' ? s.dangerCard : tone === 'warn' ? s.warnCard : tone === 'ok' ? s.okCard : tone === 'primary' ? s.primaryCard : null;
  if (!onPress) return <View style={[s.card, toneStyle, style]}>{children}</View>;
  // Layout (flex, width, margins) belongs on the touchable wrapper, or cards in a row overflow the screen.
  const flat = StyleSheet.flatten(style) ?? {};
  const outer: ViewStyle = {};
  const inner: ViewStyle = {};
  for (const [k, v] of Object.entries(flat)) {
    if (/^(flex|flexGrow|flexShrink|flexBasis|width|minWidth|maxWidth|alignSelf|margin.*|opacity)$/.test(k)) (outer as Record<string, unknown>)[k] = v;
    else (inner as Record<string, unknown>)[k] = v;
  }
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [outer, pressed && { opacity: 0.7 }]}>
      <View style={[s.card, toneStyle, inner, { flexGrow: 1 }]}>{children}</View>
    </Pressable>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={s.sectionTitle}>
      <Text style={type.label}>{children}</Text>
      {right}
    </View>
  );
}

export function Pill({ label, selected, onPress, tone, icon }: { label: string; selected?: boolean; onPress?: () => void; tone?: 'danger'; icon?: IconName }) {
  const on = selected && (tone === 'danger' ? s.pillDanger : s.pillOn);
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[s.pill, on]} accessibilityRole={onPress ? 'button' : undefined} accessibilityState={{ selected: !!selected }}>
      {icon && <Ionicons name={icon} size={14} color={selected ? (tone === 'danger' ? colors.danger : colors.primary) : colors.muted} />}
      <Text style={[s.pillText, selected && { color: tone === 'danger' ? colors.danger : colors.primary, fontWeight: '600' }]}>{label}</Text>
    </Pressable>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T | null; options: { value: T; label: string; icon?: IconName }[]; onChange: (v: T) => void }) {
  return (
    <View style={s.segmented}>
      {options.map((o) => (
        <Pressable key={o.value} onPress={() => onChange(o.value)} style={[s.segment, value === o.value && s.segmentOn]} accessibilityRole="tab" accessibilityState={{ selected: value === o.value }}>
          {o.icon && <Ionicons name={o.icon} size={16} color={value === o.value ? colors.text : colors.muted} />}
          <Text style={[s.segmentText, value === o.value && s.segmentTextOn]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** A coloured ring with the number in the middle. */
export function ScoreRing({ score, color, size = 96, label }: { score: number | null; color: string; size?: number; label?: string }) {
  return (
    <View style={[s.ring, { width: size, height: size, borderRadius: size / 2, borderColor: color, borderWidth: Math.max(3, Math.round(size * 0.075)) }]} accessibilityLabel={`${label ?? 'Score'} ${score ?? 'unknown'}`}>
      <Text style={{ fontSize: size * 0.36, fontWeight: '800', color }}>{score ?? '?'}</Text>
    </View>
  );
}

export function Row({ icon, title, subtitle, right, onPress }: { icon?: IconName; title: string; subtitle?: string; right?: ReactNode; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [s.row, pressed && { opacity: 0.6 }]}>
      {icon && <Ionicons name={icon} size={20} color={colors.primary} />}
      <View style={{ flex: 1 }}>
        <Text style={type.body}>{title}</Text>
        {subtitle && <Text style={type.small}>{subtitle}</Text>}
      </View>
      {right ?? (onPress && <Ionicons name="chevron-forward" size={18} color={colors.faint} />)}
    </Pressable>
  );
}

export function Notice({ tone, icon, children }: { tone: 'danger' | 'warn' | 'info'; icon?: IconName; children: ReactNode }) {
  const c = tone === 'danger' ? colors.danger : tone === 'warn' ? colors.warn : colors.primary;
  const bg = tone === 'danger' ? colors.dangerSoft : tone === 'warn' ? colors.warnSoft : colors.primarySoft;
  return (
    <View style={[s.notice, { backgroundColor: bg }]}>
      <Ionicons name={icon ?? (tone === 'info' ? 'information-circle' : 'alert-circle')} size={18} color={c} />
      <Text style={[type.body, { color: c, flex: 1 }]}>{children}</Text>
    </View>
  );
}

/** Text field with the app's look. `icon` puts a leading icon inside; `onClear` adds a clear button while there is text. */
export function Input({ icon, onClear, style, ...props }: TextInputProps & { icon?: IconName; onClear?: () => void }) {
  if (!icon && !onClear) return <TextInput placeholderTextColor={colors.faint} {...props} style={[s.input, style]} />;
  return (
    <View style={[s.input, s.inputRow, style]}>
      {icon && <Ionicons name={icon} size={18} color={colors.faint} />}
      <TextInput placeholderTextColor={colors.faint} {...props} style={s.inputInner} />
      {onClear && !!props.value && (
        <Pressable onPress={onClear} hitSlop={10} accessibilityLabel="Clear">
          <Ionicons name="close-circle" size={18} color={colors.faint} />
        </Pressable>
      )}
    </View>
  );
}

/** Nutri-Score letter in its usual colour. */
export function GradeBadge({ grade, size = 'sm' }: { grade: string; size?: 'sm' | 'md' }) {
  const d = size === 'md' ? 30 : 22;
  return (
    <View style={[s.grade, { width: d, height: d, borderRadius: d / 4, backgroundColor: colors.nutri[grade] ?? colors.unknown }]} accessibilityLabel={`Nutri-Score ${grade}`}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: d * 0.55 }}>{grade}</Text>
    </View>
  );
}

/** Centred message for empty lists. */
export function Empty({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return (
    <View style={s.empty}>
      <Ionicons name={icon} size={40} color={colors.faint} />
      <Text style={type.h}>{title}</Text>
      {children && <Text style={[type.small, { textAlign: 'center' }]}>{children}</Text>}
    </View>
  );
}

/**
 * Full-screen wait with a spinner, for work the app can't be used during (setting up the database): what it's doing
 * now, with the finished steps ticked above it. The spinner is native, so it keeps turning while the work holds up
 * everything else. Shown after `showAfterMs` (a quick start shows nothing); after `slowAfterMs` it says it's still going.
 */
export function Loading({ title, detail, done = [], current, showAfterMs = 300, slowAfterMs = 12000 }: {
  title: string; detail?: string; done?: string[]; current?: string | null; showAfterMs?: number; slowAfterMs?: number;
}) {
  const [shown, setShown] = useState(showAfterMs <= 0);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const a = setTimeout(() => setShown(true), showAfterMs); // quick starts don't flash the message
    const b = setTimeout(() => setSlow(true), slowAfterMs);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [showAfterMs, slowAfterMs]);
  if (!shown) return <View style={s.loading} testID="loading" />;
  return (
    <View style={s.loading} testID="loading" accessibilityRole="progressbar" accessibilityLabel={current ?? title}>
      <Ionicons name="leaf-outline" size={48} color={colors.primary} />
      <Text style={type.title}>Healthiness Scanner</Text>
      <ActivityIndicator size="large" color={colors.primary} style={{ marginVertical: space.md }} />
      <Text style={[type.h, { textAlign: 'center' }]}>{title}</Text>
      {(done.length > 0 || !!current) && (
        <View style={s.steps}>
          {done.map((d) => (
            <View key={d} style={s.step}>
              <Ionicons name="checkmark-circle" size={18} color={colors.primary} />
              <Text style={[type.small, { flex: 1 }]}>{d}</Text>
            </View>
          ))}
          {!!current && (
            <View style={s.step}>
              <Ionicons name="ellipsis-horizontal-circle" size={18} color={colors.text} />
              <Text style={[type.body, { flex: 1, fontWeight: '600' }]}>{current}…</Text>
            </View>
          )}
        </View>
      )}
      {detail && <Text style={[type.small, { textAlign: 'center' }]}>{detail}</Text>}
      {slow && <Text style={[type.small, { textAlign: 'center' }]}>Still working. This is normal on a first start; please keep the app open.</Text>}
    </View>
  );
}

/** Bottom sheet for quick details. */
export function Sheet({ visible, onClose, children }: { visible: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={s.sheet}>
        <View style={s.grabber} />
        <ScrollView contentContainerStyle={{ gap: space.md, paddingBottom: space.xl }}>{children}</ScrollView>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  loading: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.sm },
  steps: { alignSelf: 'stretch', gap: space.sm, marginVertical: space.md },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space.lg, gap: space.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  dangerCard: { backgroundColor: colors.dangerSoft, borderColor: '#F1C7C2' },
  warnCard: { backgroundColor: colors.warnSoft, borderColor: '#F2D9AE' },
  okCard: { backgroundColor: colors.okSoft, borderColor: '#C9E3CB' },
  primaryCard: { backgroundColor: colors.primarySoft, borderColor: '#C9DBE7' },
  sectionTitle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: -space.sm },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  pillOn: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  pillDanger: { backgroundColor: colors.dangerSoft, borderColor: colors.danger },
  pillText: { fontSize: 14, color: colors.text },
  segmented: { flexDirection: 'row', backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: 3 },
  segment: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 9, borderRadius: radius.sm },
  segmentOn: { backgroundColor: colors.surface, shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segmentText: { color: colors.muted, fontWeight: '600', fontSize: 14 },
  segmentTextOn: { color: colors.text },
  ring: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  notice: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', padding: space.md, borderRadius: radius.md },
  input: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: 10, fontSize: 16, color: colors.text },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: 0 },
  inputInner: { flex: 1, paddingVertical: 10, fontSize: 16, color: colors.text },
  grade: { alignItems: 'center', justifyContent: 'center' },
  empty: { alignItems: 'center', gap: space.sm, paddingVertical: 48, paddingHorizontal: space.xl },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: { maxHeight: '80%', backgroundColor: colors.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: space.lg, paddingTop: space.sm },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.line, marginBottom: space.md },
});
