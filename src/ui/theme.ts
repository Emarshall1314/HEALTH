import type { BandId } from '../engine/types';

export const colors = {
  bg: '#F6F5F1',
  surface: '#FFFFFF',
  surfaceAlt: '#EFEDE6',
  text: '#1B1B18',
  muted: '#67665F',
  faint: '#9B9A93',
  line: '#E3E1D9',
  primary: '#2D5D7B',
  primarySoft: '#E4EDF3',
  danger: '#B3261E',
  dangerSoft: '#FBEAE8',
  warn: '#9A5B00',
  warnSoft: '#FFF2DC',
  okSoft: '#E7F3E8',
  unknown: '#9A9A94',
  nutri: { A: '#038141', B: '#85BB2F', C: '#E5B700', D: '#EE8100', E: '#E63E11' } as Record<string, string>,
  band: { great: '#2E7D32', good: '#6A9F2E', caution: '#D98A0B', avoid: '#C62828' } as Record<BandId, string>,
};

export const radius = { sm: 8, md: 12, lg: 18, pill: 999 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const type = {
  title: { fontSize: 22, fontWeight: '700' as const, color: colors.text },
  h: { fontSize: 16, fontWeight: '700' as const, color: colors.text },
  body: { fontSize: 15, lineHeight: 21, color: colors.text },
  small: { fontSize: 13, lineHeight: 18, color: colors.muted },
  label: { fontSize: 12, fontWeight: '600' as const, letterSpacing: 0.4, textTransform: 'uppercase' as const, color: colors.muted },
};

export const bandLabel: Record<BandId, string> = { great: 'Great', good: 'Good', caution: 'Caution', avoid: 'Avoid' };

export const useLabel = { ingested: 'Food or drink', 'leave-on': 'Leave-on (cream, lotion, makeup)', 'rinse-off': 'Rinse-off (shampoo, soap)' } as const;
export const useShort = { ingested: 'Food', 'leave-on': 'Leave-on', 'rinse-off': 'Rinse-off' } as const;

/** Database names are sometimes all lower-case ("cane sugar"): show them in sentence case. */
export function displayName(name: string): string {
  return name && name === name.toLowerCase() ? name[0].toUpperCase() + name.slice(1) : name;
}
