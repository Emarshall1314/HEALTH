import { router, Stack } from 'expo-router';
import { SQLiteProvider, useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { useEffect } from 'react';
import { AppState, Pressable, View } from 'react-native';

import { mergeBundledSeed } from '../src/data/bundledSeed';
import { DB_NAME, migrate } from '../src/data/db';
import { checkUpdatesInBackground, resolveInBackground } from '../src/lookup/background';
import { Ionicons, type IconName } from '../src/ui/kit';
import { colors } from '../src/ui/theme';

/** Schema migrations, then merge a newer database that came with an app update. */
async function initDb(db: SQLiteDatabase) {
  await migrate(db);
  try { await mergeBundledSeed(db); } catch { /* keep the current data; try again next launch */ }
}

/** Looks up unknown ingredients and checks for database updates when the app opens or returns. */
function BackgroundWork() {
  const db = useSQLiteContext();
  useEffect(() => {
    const run = () => { resolveInBackground(db); checkUpdatesInBackground(db); };
    run();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run(); });
    return () => sub.remove();
  }, [db]);
  return null;
}

function HeaderIcon({ icon, label, to }: { icon: IconName; label: string; to: '/history' | '/settings' | '/search' }) {
  return (
    <Pressable onPress={() => router.push(to)} accessibilityRole="button" accessibilityLabel={label} hitSlop={12} style={{ padding: 4 }}>
      <Ionicons name={icon} size={24} color={colors.text} />
    </Pressable>
  );
}

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName={DB_NAME} assetSource={{ assetId: require('../assets/seed.db') }} onInit={initDb}>
      <BackgroundWork />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerShadowVisible: false,
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: '700' },
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen
          name="index"
          options={{
            title: 'Scan',
            headerRight: () => (
              <View style={{ flexDirection: 'row', gap: 18 }}>
                <HeaderIcon icon="search-outline" label="Search by name" to="/search" />
                <HeaderIcon icon="time-outline" label="History" to="/history" />
                <HeaderIcon icon="settings-outline" label="Settings" to="/settings" />
              </View>
            ),
          }}
        />
        <Stack.Screen name="camera" options={({ route }) => ({ title: (route.params as { mode?: string } | undefined)?.mode === 'nutrition' ? 'Nutrition table' : 'Ingredient label' })} />
        <Stack.Screen name="lookup" options={{ title: '' }} />
        <Stack.Screen name="search" options={{ title: 'Search by name' }} />
        <Stack.Screen name="crop" options={{ title: 'Adjust the box' }} />
        <Stack.Screen name="review" options={{ title: 'Check the ingredients' }} />
        <Stack.Screen name="nutrition" options={{ title: 'Nutrition panel' }} />
        <Stack.Screen name="result" options={{ title: '' }} />
        <Stack.Screen name="explain" options={{ title: 'How it was calculated' }} />
        <Stack.Screen name="ingredient" options={{ title: '' }} />
        <Stack.Screen name="history" options={{ title: 'History' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="ai-entries" options={{ title: 'AI-assessed ingredients' }} />
      </Stack>
    </SQLiteProvider>
  );
}
