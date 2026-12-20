import { defineConfig } from 'vitest/config';

const styleModule = '@qms/style';

export default defineConfig({
  test: {
    testTimeout: 15000,
  },
  resolve: {
    alias: {
      '@soundworkbench/workbench-kit/chunk-loader': new URL('./tests/chunk-loader.ts', import.meta.url).pathname,
    },
  },
  plugins: [
    {
      name: 'qms-test-css',
      resolveId(id) {
        return id === styleModule ? '\0' + styleModule : undefined;
      },
      load(id) {
        return id === '\0' + styleModule ? 'export default "";' : undefined;
      },
    },
  ],
});
