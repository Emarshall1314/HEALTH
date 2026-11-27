import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';

import { DB_NAME, migrate } from '../src/data/db';
import { colors } from '../src/ui/theme';

export default function RootLayout() {
  return (
    // First launch copies the bundled seed database; later launches open the existing file.
    <SQLiteProvider databaseName={DB_NAME} assetSource={{ assetId: require('../assets/seed.db') }} onInit={migrate}>
      <Stack screenOptions={{ headerStyle: { backgroundColor: colors.bg }, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Screen name="index" options={{ title: 'Scan' }} />
        <Stack.Screen name="lookup" options={{ title: 'Looking up' }} />
        <Stack.Screen name="crop" options={{ title: 'Crop to the list' }} />
        <Stack.Screen name="review" options={{ title: 'Check the text' }} />
        <Stack.Screen name="nutrition" options={{ title: 'Nutrition panel' }} />
        <Stack.Screen name="result" options={{ title: 'Result' }} />
      </Stack>
    </SQLiteProvider>
  );
}
