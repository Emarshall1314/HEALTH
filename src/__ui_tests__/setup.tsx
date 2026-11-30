// Stand-ins for native modules, so the real screens and navigation run under Jest.
/* eslint-disable @typescript-eslint/no-require-imports */
import type { ReactNode } from 'react';

// ---- database: the shipped seed.db on node:sqlite, a fresh copy per test file ----
jest.mock('expo-sqlite', () => {
  const React = require('react');
  const { seedCopy } = require('../test-utils/fakeExpoDb');
  const state: { db: unknown } = { db: null };
  const getDb = () => { if (!state.db) state.db = seedCopy(); return state.db; };
  const Ctx = React.createContext(null);
  function SQLiteProvider({ children, onInit }: { children: ReactNode; onInit?: (db: unknown) => Promise<void> }) {
    const [ready, setReady] = React.useState(false);
    React.useEffect(() => { (async () => { await onInit?.(getDb()); setReady(true); })(); }, [onInit]);
    return ready ? React.createElement(Ctx.Provider, { value: getDb() }, children) : null;
  }
  return {
    SQLiteProvider,
    useSQLiteContext: () => React.useContext(Ctx),
    importDatabaseFromAssetAsync: jest.fn(async () => {}),
    openDatabaseSync: jest.fn(() => getDb()),
    deleteDatabaseSync: jest.fn(),
    __testDb: getDb,
  };
});

// ---- camera and OCR ----
jest.mock('expo-camera', () => {
  const React = require('react');
  const takePicture = jest.fn(async () => ({ uri: 'file:///photo.jpg', width: 1000, height: 1400 }));
  const { View } = require('react-native');
  const CameraView = React.forwardRef(function CameraView(props: object, ref: React.Ref<unknown>) {
    React.useImperativeHandle(ref, () => ({ takePictureAsync: takePicture }));
    return React.createElement(View, { testID: 'camera', ...props });
  });
  return { CameraView, useCameraPermissions: () => [{ granted: true }, jest.fn()], __takePicture: takePicture };
});
jest.mock('@infinitered/react-native-mlkit-text-recognition', () => ({ recognizeText: jest.fn(async () => ({ text: '', blocks: [] })) }));
jest.mock('expo-image-manipulator', () => {
  const ctx = { crop: () => ctx, resize: () => ctx, renderAsync: async () => ({ width: 1000, height: 600, saveAsync: async (o?: { base64?: boolean }) => ({ uri: 'file:///crop.jpg', ...(o?.base64 && { base64: 'QUJD' }) }) }) };
  return { ImageManipulator: { manipulate: () => ctx }, SaveFormat: { JPEG: 'jpeg' } };
});

// ---- secure storage, files, sharing ----
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => { store.set(k, v); }),
    deleteItemAsync: jest.fn(async (k: string) => { store.delete(k); }),
  };
});
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => {}), isAvailableAsync: jest.fn(async () => true) }));
jest.mock('expo-file-system', () => ({
  File: class { write() {} get uri() { return 'file:///x.csv'; } },
  Paths: { cache: 'file:///cache' },
}));

// ---- network: offline unless a test routes it ----
beforeEach(() => {
  global.fetch = jest.fn(async () => { throw new Error('Network request failed'); }) as unknown as typeof fetch;
});
