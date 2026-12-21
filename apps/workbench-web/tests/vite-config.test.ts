// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import viteConfig from '../vite.config.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(appRoot, '../..');

describe('workbench-web vite.config.mjs aliases and styles.css', () => {
  it('places records and showcase aliases before root @soundworkbench/workbench-kit and targets existing files', () => {
    const aliases = viteConfig.resolve?.alias;
    expect(Array.isArray(aliases)).toBe(true);
    if (!Array.isArray(aliases)) return;

    const rootIndex = aliases.findIndex((entry) => entry.find === '@soundworkbench/workbench-kit');
    expect(rootIndex).toBeGreaterThan(-1);

    const expected = [
      {
        find: '@soundworkbench/workbench-kit/records.css',
        replacement: path.join(repoRoot, 'packages/workbench-kit/src/records.css'),
      },
      {
        find: '@soundworkbench/workbench-kit/records',
        replacement: path.join(repoRoot, 'packages/workbench-kit/src/records.tsx'),
      },
      {
        find: '@soundworkbench/workbench-kit/showcase.css',
        replacement: path.join(repoRoot, 'packages/workbench-kit/src/showcase.css'),
      },
      {
        find: '@soundworkbench/workbench-kit/showcase',
        replacement: path.join(repoRoot, 'packages/workbench-kit/src/showcase.tsx'),
      },
    ];

    for (const item of expected) {
      const idx = aliases.findIndex((entry) => entry.find === item.find);
      expect(idx, `alias ${item.find} must exist`).toBeGreaterThan(-1);
      expect(idx, `alias ${item.find} must precede root alias`).toBeLessThan(rootIndex);
      expect(aliases[idx].replacement).toBe(item.replacement);
      expect(existsSync(aliases[idx].replacement), `target file for ${item.find} must exist`).toBe(true);
    }

    const recordsCssIdx = aliases.findIndex((entry) => entry.find === '@soundworkbench/workbench-kit/records.css');
    const recordsIdx = aliases.findIndex((entry) => entry.find === '@soundworkbench/workbench-kit/records');
    const showcaseCssIdx = aliases.findIndex((entry) => entry.find === '@soundworkbench/workbench-kit/showcase.css');
    const showcaseIdx = aliases.findIndex((entry) => entry.find === '@soundworkbench/workbench-kit/showcase');
    expect(recordsCssIdx).toBeLessThan(recordsIdx);
    expect(showcaseCssIdx).toBeLessThan(showcaseIdx);

    for (const entry of aliases) {
      expect(existsSync(entry.replacement), `alias target ${entry.replacement} must exist`).toBe(true);
    }
  });

  it('imports controls.css, content.css, and records.css in order in src/styles.css', () => {
    const css = readFileSync(path.join(appRoot, 'src/styles.css'), 'utf8');
    const controlsIdx = css.indexOf('@import "../../../packages/workbench-kit/src/controls.css";');
    const contentIdx = css.indexOf('@import "../../../packages/workbench-kit/src/content.css";');
    const recordsIdx = css.indexOf('@import "../../../packages/workbench-kit/src/records.css";');

    expect(controlsIdx).toBeGreaterThan(-1);
    expect(contentIdx).toBeGreaterThan(controlsIdx);
    expect(recordsIdx).toBeGreaterThan(contentIdx);
  });
});
