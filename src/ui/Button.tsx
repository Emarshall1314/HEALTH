import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text } from 'react-native';

import type { IconName } from './kit';
import { colors, radius } from './theme';

export function Button({ label, onPress, kind = 'primary', disabled, icon }: { label: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'quiet'; disabled?: boolean; icon?: IconName }) {
  const fg = kind === 'primary' ? '#fff' : colors.primary;
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button"
      style={({ pressed }) => [styles.btn, styles[kind], disabled && styles.disabled, pressed && { opacity: 0.75 }]}>
      {icon && <Ionicons name={icon} size={18} color={fg} />}
      <Text style={[styles.text, { color: fg }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { flexDirection: 'row', gap: 8, paddingVertical: 14, paddingHorizontal: 16, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  primary: { backgroundColor: colors.primary },
  secondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  quiet: { backgroundColor: 'transparent', paddingVertical: 10 },
  disabled: { opacity: 0.45 },
  text: { fontSize: 16, fontWeight: '600' },
});
