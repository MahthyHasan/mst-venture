import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    testTimeout: 20_000,
    root: './',
    include: ['**/*.e2e-spec.ts'],
  },
});
