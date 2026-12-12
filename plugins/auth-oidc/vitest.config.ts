import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@nocobase/server': resolve(__dirname, 'tests/mocks/nocobase-server.ts'),
      '@nocobase/auth': resolve(__dirname, 'tests/mocks/nocobase-auth.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
