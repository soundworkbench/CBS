import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { maxWorkers: 2 },
  resolve: {
    alias: {
      '@nocobase/client': fileURLToPath(new URL('./tests/host-client.ts', import.meta.url)),
      '@nocobase/database': fileURLToPath(new URL('./tests/host-database.ts', import.meta.url)),
      '@nocobase/server': fileURLToPath(new URL('./tests/host-server.ts', import.meta.url)),
      '@workbench-shell/style': fileURLToPath(new URL('./src/client/styles.css', import.meta.url)) + '?inline',
    },
  },
});
