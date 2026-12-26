import { defineConfig } from 'vitest/config';

const styleModule = '@planning/scoped-css';

export default defineConfig({
  resolve: { alias: { '@soundworkbench/workbench-kit/chunk-loader': new URL('./tests/chunk-loader.ts', import.meta.url).pathname } },
  plugins: [{
    name: 'planning-test-css',
    resolveId(id) { return id === styleModule ? '\0' + styleModule : undefined; },
    load(id) { return id === '\0' + styleModule ? 'export default "";' : undefined; },
  }],
});
