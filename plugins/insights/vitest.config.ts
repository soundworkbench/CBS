import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { setupFiles: ['./tests/dom-setup.ts'] },
  resolve: {
    alias: {
      '@insights/style': fileURLToPath(new URL('./src/client/styles.css', import.meta.url)) + '?inline',
    },
  },
});
