// Navigation helpers so Android's back button always goes somewhere sensible.
// Rules: one result screen per scan (edits and extra photos return to it, they don't stack a new one);
// transient steps (lookup, crop) are replaced by the next step, so back skips them.
import { router, useNavigation, usePreventRemove, type Href } from 'expo-router';
import { useRef } from 'react';
import { Alert } from 'react-native';

/** Back to the result already in the stack (it re-reads the scan), or replace this step with one. */
export function goToResult() {
  router.dismissTo('/result');
}

/** Photograph the label or nutrition table for the scan in progress. */
export function photoStep(mode: 'label' | 'nutrition', how: 'push' | 'replace' = 'push') {
  const href: Href = { pathname: '/camera', params: { mode } };
  if (how === 'replace') router.replace(href);
  else router.push(href);
}

/** Retake: return to the camera this photo came from, or open one in its place. */
export function retake(mode: 'label' | 'nutrition', previousRoute: string | undefined) {
  if (previousRoute === 'camera' || (mode === 'label' && previousRoute === 'index')) router.back();
  else photoStep(mode, 'replace');
}

/** Start over from the Scan screen, dropping everything above it. */
export function backToScan() {
  if (router.canDismiss()) router.dismissAll();
}

/** Name of the screen below this one in the stack. */
export function usePreviousRoute(): string | undefined {
  const state = useNavigation().getState();
  return state ? state.routes[state.index - 1]?.name : undefined;
}

/**
 * Ask before back (button, gesture or header arrow) throws away typing. Returns `leave`: call it just
 * before navigating away on purpose (saving), so that doesn't ask.
 */
export function useConfirmDiscard(dirty: boolean, what: string): () => void {
  const navigation = useNavigation();
  const leaving = useRef(false);
  usePreventRemove(dirty, ({ data }) => {
    if (leaving.current) { navigation.dispatch(data.action); return; }
    Alert.alert('Discard your changes?', `${what} hasn't been used yet.`, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => navigation.dispatch(data.action) },
    ]);
  });
  return () => { leaving.current = true; };
}
