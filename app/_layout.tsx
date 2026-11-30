import { router, Stack } from 'expo-router';
import { SQLiteProvider, useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, ScrollView, Text, View } from 'react-native';

import { mergeBundledSeed } from '../src/data/bundledSeed';
import { DB_NAME, migrate } from '../src/data/db';
import { checkUpdatesInBackground, resolveInBackground } from '../src/lookup/background';
import { Ionicons, Loading, type IconName } from '../src/ui/kit';
import { colors } from '../src/ui/theme';

/** Schema migrations, then merge a newer database that came with an app update. */
async function initDb(db: SQLiteDatabase, onMerge?: () => Promise<void>) {
  await migrate(db);
  try { await mergeBundledSeed(db, onMerge); } catch { /* keep the current data; try again next launch */ }
}

const STARTING = { title: 'Getting the ingredient database ready…', detail: 'The first start after installing takes a little while. Later starts are quick.' };
const UPDATING = { title: 'Adding the new ingredient database…', detail: 'This app update brought new ingredient data. Your history and settings are kept. This only happens once.' };
/** Gives the loading screen a moment to show before work that holds the app up. */
const paint = () => new Promise<void>((r) => setTimeout(r, 50));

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

/** A screen that throws shows what went wrong (screenshot it) instead of closing the app. */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => Promise<void> }) {
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ padding: 24, paddingTop: 64, gap: 12 }}>
      <Ionicons name="bug-outline" size={40} color={colors.danger} />
      <Text style={{ fontSize: 20, fontWeight: '700', color: colors.text }}>Something went wrong</Text>
      <Text style={{ color: colors.muted }}>Take a screenshot of this to report it, then try again.</Text>
      <Text selectable style={{ color: colors.text, fontWeight: '600' }}>{error.message}</Text>
      <Text selectable style={{ color: colors.muted, fontSize: 11 }}>{(error.stack ?? '').split('\n').slice(0, 8).join('\n')}</Text>
      <Pressable onPress={retry} style={{ backgroundColor: colors.primary, padding: 14, borderRadius: 12, alignItems: 'center' }} accessibilityRole="button">
        <Text style={{ color: '#fff', fontWeight: '600' }}>Try again</Text>
      </Pressable>
      <Pressable onPress={() => { if (router.canDismiss()) router.dismissAll(); retry(); }} style={{ padding: 12, alignItems: 'center' }} accessibilityRole="button">
        <Text style={{ color: colors.primary, fontWeight: '600' }}>Back to Scan</Text>
      </Pressable>
    </ScrollView>
  );
}

export default function RootLayout() {
  // Until the database is copied (first start) or merged (after an update), show what's happening, not a blank screen.
  const [loading, setLoading] = useState<typeof STARTING | null>(STARTING);
  const onInit = useCallback(async (db: SQLiteDatabase) => {
    await initDb(db, async () => { setLoading(UPDATING); await paint(); });
    setLoading(null);
  }, []);
  return (
    <>
      {loading && <Loading title={loading.title} detail={loading.detail} />}
      <SQLiteProvider databaseName={DB_NAME} assetSource={{ assetId: require('../assets/seed.db') }} onInit={onInit}>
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
          <Stack.Screen name="burst" options={{ title: 'Reading your photos', headerBackVisible: false, gestureEnabled: false }} />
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
    </>
  );
}
