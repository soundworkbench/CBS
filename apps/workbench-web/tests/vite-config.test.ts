// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import viteConfig from '../vite.config.mjs';
import vitestConfig from '../vitest.config.mjs';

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

  it('keeps vitest.config.mjs workbench-kit subpath aliases aligned with vite.config.mjs before root alias', () => {
    const viteAliases = viteConfig.resolve?.alias;
    const vitestAliases = vitestConfig.resolve?.alias;
    expect(Array.isArray(viteAliases)).toBe(true);
    expect(Array.isArray(vitestAliases)).toBe(true);
    if (!Array.isArray(viteAliases) || !Array.isArray(vitestAliases)) return;

    const vitestRootIndex = vitestAliases.findIndex((entry) => entry.find === '@soundworkbench/workbench-kit');
    expect(vitestRootIndex).toBeGreaterThan(-1);

    for (const viteEntry of viteAliases) {
      if (typeof viteEntry.find !== 'string' || !viteEntry.find.startsWith('@soundworkbench/workbench-kit')) {
        continue;
      }
      const idx = vitestAliases.findIndex((entry) => entry.find === viteEntry.find);
      expect(idx, `vitest alias ${viteEntry.find} must exist`).toBeGreaterThan(-1);
      expect(vitestAliases[idx].replacement).toBe(viteEntry.replacement);
      expect(existsSync(vitestAliases[idx].replacement), `vitest alias target ${vitestAliases[idx].replacement} must exist`).toBe(true);
      if (viteEntry.find !== '@soundworkbench/workbench-kit') {
        expect(idx, `vitest alias ${viteEntry.find} must precede root alias`).toBeLessThan(vitestRootIndex);
      }
    }
  });

  it('exports empty string for records.css?raw while keeping expanded record styles in src/styles.css', async () => {
    const styles = viteConfig.plugins.find((plugin: { name: string }) => plugin.name === 'workbench-web-virtual-styles');
    const raw = await styles.load(path.join(repoRoot, 'packages/workbench-kit/src/records.css?raw').replaceAll('\\', '/'));
    expect(raw).toBe('export default "";');

    const global = await styles.transform('', path.join(appRoot, 'src/styles.css'));
    expect(global.code.match(/\.sw-rc-view-modified\b/g)).toHaveLength(1);
    expect(global.code).toContain('.sw-rc-tree');
    expect(global.code).toContain('.sw-cv-toolbar');
    expect(global.code).toContain('.sw-rc-section');
    expect(global.code).not.toContain('@import');
  });

  it('exports empty string for @workbench-shell/style while keeping full shell styles in src/styles.css', async () => {
    const styles = viteConfig.plugins.find((plugin: { name: string }) => plugin.name === 'workbench-web-virtual-styles');
    const resolved = styles.resolveId('@workbench-shell/style');
    expect(resolved).toBe('\0virtual:@workbench-shell/style');
    expect(await styles.load(resolved)).toBe('export default "";');

    const global = await styles.transform('', path.join(appRoot, 'src/styles.css'));
    expect(global.code).toMatch(/\.sw-shell-root\[data-theme=["']?dark["']?\]/);
    expect(global.code).toMatch(/\.sw-shell-root\[data-theme=["']?light["']?\]/);
    expect(global.code).toContain('.sw-bootstrap');
    expect(global.code).toMatch(/max-width:\s*959px/);
    expect(global.code).toMatch(/max-width:\s*760px/);
    expect(global.code).toContain('--sw-accent:');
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
