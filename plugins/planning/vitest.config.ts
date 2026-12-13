import { defineConfig } from 'vitest/config';

const styleModule = '@planning/scoped-css';

export default defineConfig({
  plugins: [{
    name: 'planning-test-css',
    resolveId(id) { return id === styleModule ? '\0' + styleModule : undefined; },
    load(id) { return id === '\0' + styleModule ? 'export default "";' : undefined; },
  }],
});
