import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  test: {
    testTimeout: 30000,
    hookTimeout: 30000,
    alias: { '@nocobase/client': fileURLToPath(new URL('./tests/fixtures/nocobase-client.ts', import.meta.url)) },
    environment: 'node',
    testTimeout: 30000,
    hookTimeout: 30000,
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['./tests/fixtures/dom.ts', './tests/fixtures/vault-temp-setup.ts'],
  },
});
