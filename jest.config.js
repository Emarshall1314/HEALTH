/** Engine tests run in plain Node: the engine has no React or native deps. */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src', '<rootDir>/fixtures'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', {
      tsconfig: { module: 'commonjs', target: 'es2020', esModuleInterop: true, resolveJsonModule: true, strict: true, skipLibCheck: true, isolatedModules: true, rootDir: '.' },
    }],
  },
};
