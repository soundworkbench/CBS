import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@ontology/style': fileURLToPath(new URL('./src/client/styles.css', import.meta.url)) + '?inline',
    },
  },
});
