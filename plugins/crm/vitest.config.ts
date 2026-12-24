import { defineConfig } from 'vitest/config';

const styleModule = '@crm/style';

export default defineConfig({
  resolve: {
    alias: {
      '@soundworkbench/workbench-kit/chunk-loader': new URL('./tests/chunk-loader.ts', import.meta.url).pathname,
    },
  },
  plugins: [
    {
      name: 'crm-test-css',
      resolveId(id) {
        return id === styleModule ? '\0' + styleModule : undefined;
      },
      load(id) {
        return id === '\0' + styleModule ? 'export default "";' : undefined;
      },
    },
  ],
});
