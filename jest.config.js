/**
 * Two projects:
 * - engine: the pure TypeScript engine, data layer and lookups, in plain Node.
 * - ui: the real screens and navigation (expo-router testing library) with native modules replaced by
 *   stand-ins and the real shipped seed.db on node:sqlite. Run one with `npx jest --selectProjects ui`.
 */
const engine = {
  displayName: 'engine',
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/fixtures'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', {
      tsconfig: { module: 'commonjs', target: 'es2020', esModuleInterop: true, resolveJsonModule: true, strict: true, skipLibCheck: true, isolatedModules: true, rootDir: '.' },
    }],
  },
};

const ui = {
  displayName: 'ui',
  preset: 'jest-expo',
  roots: ['<rootDir>/src/__ui_tests__'],
  testMatch: ['**/*.test.tsx'],
  setupFilesAfterEnv: ['<rootDir>/src/__ui_tests__/setup.tsx'],
};

module.exports = { projects: [engine, ui] };
