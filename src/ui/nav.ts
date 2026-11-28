// Navigation helpers so Android's back button always goes somewhere sensible.
// Rules: one result screen per scan (edits and extra photos return to it, they don't stack a new one);
// transient steps (lookup, crop) are replaced by the next step, so back skips them.
import { router, usePreventRemove, type Href } from 'expo-router';
import { useNavigationState } from 'expo-router/react-navigation';
import { useEffect, useState } from 'react';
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

/** Another photo of the same list (the other side of a rounded bottle): its reading is joined to the current one. */
export function addLabelPhoto() {
  router.push({ pathname: '/camera', params: { mode: 'label', append: '1' } });
}

/** Back to the check screen already in the stack (after adding a photo). */
export function goToReview() {
  router.dismissTo('/review');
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
  return useNavigationState((s: { routes: { name: string }[]; index: number } | undefined) => s?.routes[s.index - 1]?.name);
}

/**
 * Ask before back (button, gesture or header arrow) throws away typing. Returns `leaveThen(go)`: use it to
 * navigate away on purpose (saving). It lifts the protection first and navigates once that has taken effect.
 */
export function useConfirmDiscard(dirty: boolean, what: string): (go: () => void) => void {
  // expo-router's usePreventRemove keeps blocking while its flag is true, and the flag is React state:
  // navigating in the same tick is blocked, and re-dispatching from the callback loops (that crashed the app
  // on "Score it"). So the flag goes false first, and the navigation runs after that render.
  const [pending, setPending] = useState<{ go: () => void } | null>(null);
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(pending.go, 0);
    return () => clearTimeout(t);
  }, [pending]);
  const [discarded, setDiscarded] = useState(false);
  usePreventRemove(dirty && !pending && !discarded, ({ repeat }) => {
    Alert.alert('Discard your changes?', `${what} hasn't been used yet.`, [
      { text: 'Keep editing', style: 'cancel' },
      // The flag goes false with the action, as the hook expects, so the screen isn't left half-protected.
      { text: 'Discard', style: 'destructive', onPress: () => { setDiscarded(true); repeat(); } },
    ]);
  });
  return (go) => setPending({ go });
}
