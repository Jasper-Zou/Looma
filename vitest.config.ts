import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@looma/plugin-sdk': path.resolve(rootDir, 'packages/plugin-sdk/src/index.ts'),
      '@looma/kernel/node': path.resolve(rootDir, 'packages/kernel/src/node.ts'),
      '@looma/kernel': path.resolve(rootDir, 'packages/kernel/src/index.ts'),
      '@looma/ui-kit': path.resolve(rootDir, 'packages/ui-kit/src/index.ts'),
      '@looma/plugins': path.resolve(rootDir, 'plugins'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: [
      'packages/*/test/**/*.test.ts',
      'plugins/*/test/**/*.test.ts',
      'apps/*/test/**/*.test.ts',
      'tests/unit/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**'],
  },
});
