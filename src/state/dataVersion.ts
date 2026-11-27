// Bumped whenever the ingredient database changes (e.g. unknowns resolved online), so screens re-score.
import { useSyncExternalStore } from 'react';

let version = 0;
const listeners = new Set<() => void>();

export function bumpDataVersion() {
  version++;
  for (const l of listeners) l();
}

export function useDataVersion(): number {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => version);
}
