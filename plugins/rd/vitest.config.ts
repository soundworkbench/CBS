import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  test: {
    alias: { '@nocobase/client': fileURLToPath(new URL('./tests/fixtures/nocobase-client.ts', import.meta.url)) },
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['./tests/fixtures/dom.ts', './tests/fixtures/vault-temp-setup.ts'],
  },
});
