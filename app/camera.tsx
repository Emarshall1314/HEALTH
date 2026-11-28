// The camera as a step inside a scan: photograph the label or nutrition table for the product in progress.
// Back returns to where you came from (the result, or the barcode lookup).
import { useLocalSearchParams } from 'expo-router';

import { Camera } from '../src/ui/Camera';

export default function CameraStep() {
  const { mode, append } = useLocalSearchParams<{ mode?: 'label' | 'nutrition'; append?: string }>();
  return <Camera initialMode={mode === 'nutrition' ? 'nutrition' : 'label'} step append={append === '1'} />;
}
