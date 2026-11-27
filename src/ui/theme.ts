import type { BandId } from '../engine/types';

export const colors = {
  bg: '#FAFAF7', card: '#FFFFFF', text: '#1C1C1A', muted: '#6B6B66', line: '#E4E3DD', accent: '#2F5D8C',
  unknown: '#9A9A94', danger: '#B3261E',
  band: { great: '#2E7D32', good: '#689F38', caution: '#E08E0B', avoid: '#C62828' } as Record<BandId, string>,
};

export const bandLabel: Record<BandId, string> = { great: 'Great', good: 'Good', caution: 'Caution', avoid: 'Avoid' };

export const useLabel = { ingested: 'Food or drink', 'leave-on': 'Leave-on (cream, lotion, makeup)', 'rinse-off': 'Rinse-off (shampoo, soap)' } as const;
