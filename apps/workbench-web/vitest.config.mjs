import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { shellPrefetch } from './scripts/shell-prefetch.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

export default defineConfig({
  root: __dirname,
  esbuild: {
    jsx: 'automatic',
  },
  plugins: [
    shellPrefetch(),
    {
      name: 'mock-virtual-styles',
      resolveId(source) {
        if (
          source === '@workbench-shell/style' ||
          source === '@hub/style' ||
          source === '@insights/style' ||
          source === '@planning/scoped-css' ||
          source === '@ontology/style' ||
          source === '@qms/style' ||
          source === '@crm/style'
        ) {
          return `\0mock:${source}`;
        }
        return null;
      },
      load(id) {
        if (id.startsWith('\0mock:')) return 'export default "";';
        return null;
      },
    },
  ],
  resolve: {
    alias: [
      { find: '@nocobase/client', replacement: path.join(__dirname, 'src/nocobase-compat.tsx') },
      { find: '@soundworkbench/workbench-kit/chunk-loader', replacement: path.join(__dirname, 'src/planning-chunk-loader.ts') },
      { find: '@soundworkbench/workbench-kit/patterns', replacement: path.join(repoRoot, 'packages/workbench-kit/src/patterns.tsx') },
      { find: '@soundworkbench/workbench-kit/viewer', replacement: path.join(repoRoot, 'packages/workbench-kit/src/viewer.ts') },
      { find: '@soundworkbench/workbench-kit/table', replacement: path.join(repoRoot, 'packages/workbench-kit/src/table.tsx') },
      { find: '@soundworkbench/workbench-kit/grid', replacement: path.join(repoRoot, 'packages/workbench-kit/src/grid.tsx') },
      { find: '@soundworkbench/workbench-kit/charts', replacement: path.join(repoRoot, 'packages/workbench-kit/src/charts.tsx') },
      { find: '@soundworkbench/workbench-kit/runtime', replacement: path.join(repoRoot, 'packages/workbench-kit/src/runtime.ts') },
      { find: '@soundworkbench/workbench-kit/blueprint.css', replacement: path.join(repoRoot, 'packages/workbench-kit/src/blueprint/blueprint.css') },
      { find: '@soundworkbench/workbench-kit/blueprint', replacement: path.join(repoRoot, 'packages/workbench-kit/src/blueprint/index.ts') },
      { find: '@soundworkbench/workbench-kit/records.css', replacement: path.join(repoRoot, 'packages/workbench-kit/src/records.css') },
      { find: '@soundworkbench/workbench-kit/records', replacement: path.join(repoRoot, 'packages/workbench-kit/src/records.tsx') },
      { find: '@soundworkbench/workbench-kit/showcase.css', replacement: path.join(repoRoot, 'packages/workbench-kit/src/showcase.css') },
      { find: '@soundworkbench/workbench-kit/showcase', replacement: path.join(repoRoot, 'packages/workbench-kit/src/showcase.tsx') },
      { find: '@soundworkbench/workbench-kit', replacement: path.join(repoRoot, 'packages/workbench-kit/src/index.tsx') },
    ],
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
