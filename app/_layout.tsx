import { router, Stack } from 'expo-router';
import { AppState, Pressable, Text, View } from 'react-native';
import { SQLiteProvider, useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { useEffect } from 'react';

import { DB_NAME, migrate } from '../src/data/db';
import { mergeBundledSeed } from '../src/data/bundledSeed';
import { checkUpdatesInBackground, resolveInBackground } from '../src/lookup/background';
import { colors } from '../src/ui/theme';

/** Schema migrations, then merge a newer database that came with an app update. */
async function initDb(db: SQLiteDatabase) {
  await migrate(db);
  try { await mergeBundledSeed(db); } catch { /* keep the current data; try again next launch */ }
}

/** Looks up unknown ingredients whenever the app opens or comes back to the foreground. */
function BackgroundResolver() {
  const db = useSQLiteContext();
  useEffect(() => {
    const run = () => { resolveInBackground(db); checkUpdatesInBackground(db); };
    run();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run(); });
    return () => sub.remove();
  }, [db]);
  return null;
}

export default function RootLayout() {
  return (
    // First launch copies the bundled seed database; later launches open the existing file.
    <SQLiteProvider databaseName={DB_NAME} assetSource={{ assetId: require('../assets/seed.db') }} onInit={initDb}>
      <BackgroundResolver />
      <Stack screenOptions={{ headerStyle: { backgroundColor: colors.bg }, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen
          name="index"
          options={{
            title: 'Scan',
            headerRight: () => (
              <View style={{ flexDirection: 'row', gap: 18 }}>
                <Pressable onPress={() => router.push('/history')} accessibilityRole="button" hitSlop={10}>
                  <Text style={{ color: colors.accent, fontSize: 16, fontWeight: '600' }}>History</Text>
                </Pressable>
                <Pressable onPress={() => router.push('/settings')} accessibilityRole="button" hitSlop={10}>
                  <Text style={{ color: colors.accent, fontSize: 16, fontWeight: '600' }}>Settings</Text>
                </Pressable>
              </View>
            ),
          }}
        />
        <Stack.Screen name="lookup" options={{ title: 'Looking up' }} />
        <Stack.Screen name="crop" options={{ title: 'Crop to the list' }} />
        <Stack.Screen name="review" options={{ title: 'Check the text' }} />
        <Stack.Screen name="nutrition" options={{ title: 'Nutrition panel' }} />
        <Stack.Screen name="result" options={{ title: 'Result' }} />
        <Stack.Screen name="explain" options={{ title: 'How it was calculated' }} />
        <Stack.Screen name="ingredient" options={{ title: 'Ingredient' }} />
        <Stack.Screen name="history" options={{ title: 'History' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="ai-entries" options={{ title: 'AI-assessed ingredients' }} />
      </Stack>
    </SQLiteProvider>
  );
}
