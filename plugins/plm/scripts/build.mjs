import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { build, transform } from 'esbuild';
import './fixtures.mjs';
import { prepareGraph, splitClient, declaration, recordGraph } from './client.mjs';
import { includeNotices } from './notices.mjs';
import { buildWorkbenchPlugin } from '../../../scripts/build-workbench-plugin.mjs';

export const RD_THEME_VARIABLES = {
  accent: '--sw-accent', accentSoft: '--sw-accent-soft', surface: '--sw-surface',
  mutedSurface: '--sw-muted-surface', text: '--sw-text', mutedText: '--sw-muted-text', border: '--sw-border',
};

export async function runBuild() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const manifest = JSON.parse(readFileSync('package.json'));
  const serverExternals = ['@nocobase/*', 'pg', 'pg-native', 'node:*'];
  const client = await splitClient();
  const modules = prepareGraph(client);
  assert.deepEqual(manifest.clientChunks, declaration(modules), 'Review client split points and update clientChunks');
  const server = await build({
    entryPoints: ['src/server/index.ts'], bundle: true, platform: 'node', target: 'node20', format: 'cjs',
    write: false, metafile: true, external: serverExternals,
  });
  const libraries = new Set();
  function collect(meta) {
    for (const input of Object.keys(meta.inputs)) {
      const name = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
      if (name) libraries.add(name);
    }
  }
  const parser = await build({
    entryPoints: ['src/server/preview/worker.ts'], bundle: true, platform: 'node', target: 'node20',
    format: 'cjs', minify: true, legalComments: 'none', write: false, metafile: true, loader: { '.wasm': 'binary' },
  });
  collect(parser.metafile);
  collect(server.metafile);
  collect(client.metafile);
  libraries.add(path.relative(root, path.dirname(fileURLToPath(import.meta.resolve('three'))) + '/..'));

  // Stage generated split points outside the source tree. The shared builder owns
  // AMD wrapping, alias validation, fingerprints, limits and archive assets.
  const scratch = mkdtempSync(path.join(root, '.rd-build-'));
  const plugin = path.join(scratch, 'plugins/plm');
  try {
    for (const dir of ['src/client/compiled', 'src/server', 'archive-assets/server/data']) {
      mkdirSync(path.join(plugin, dir), { recursive: true });
    }
    const config = existsSync('../../org/active/organization.json') ? 'org/active/organization.json' : 'org/default/organization.json';
    mkdirSync(path.dirname(path.join(scratch, config)), { recursive: true });
    copyFileSync('../../' + config, path.join(scratch, config));
    copyFileSync('package.json', path.join(plugin, 'package.json'));
    copyFileSync('src/client/bootstrap.ts', path.join(plugin, 'src/client/index.tsx'));
    copyFileSync('src/client/deferPanel.tsx', path.join(plugin, 'src/client/deferPanel.tsx'));
    writeFileSync(path.join(plugin, 'src/client/styles.css'), '/* Scoped styles are bundled with the application. */');
    writeFileSync(path.join(plugin, 'src/server/index.ts'),
      'export * from "../../../../../src/server/index";export {default} from "../../../../../src/server/index";');
    for (const [id, item] of modules) writeFileSync(path.join(plugin, manifest.clientChunks[id]), item.source);
    for (const file of manifest.archiveFiles.filter(f => f.startsWith('dist/server/data/'))) {
      const isStep = file.endsWith('.step');
      const source = isStep ? file.replace('dist/', 'archive-assets/') : file.replace('dist/', 'src/');
      if (isStep) {
        assert(!existsSync(file.replace('dist/', 'src/')), 'Duplicate STEP source under src/server/data: ' + file);
      }
      copyFileSync(source, path.join(plugin, file.replace('dist/', 'archive-assets/')));
    }
    includeNotices(root, libraries, path.join(plugin, 'archive-assets/THIRD_PARTY_NOTICES.md'));
    await buildWorkbenchPlugin(pathToFileURL(path.join(plugin, 'scripts/build.mjs')), {
      scope: '.cry-rd-root', cssModule: 'rd-theme', useAntd: true, serverExternals,
      variables: RD_THEME_VARIABLES,
      clientChunkAliases: Object.fromEntries([...modules].map(([id,item])=>[id,item.aliases])),
    });
    const serverFile = path.join(plugin, 'dist/server/index.js');
    const compact = await transform(readFileSync(serverFile, 'utf8'), {
      target:'node20', minify:true, charset:'utf8', legalComments:'eof',
    });
    const marker = /["']__RD_PREVIEW_WORKER__["']/;
    assert(marker.test(compact.code), 'Missing preview worker slot');
    // Use SVG 2 local href references and keep parser diagnostics self-contained.
    const worker = parser.outputFiles[0].text
      .replace(/,"xmlns:xlink":"[^"]+"/g, '')
      .replaceAll('"xlink:href"', '"href"')
      .replace(/If it is, see https?:[^"]+/, 'Check the archive format.');
    const literal = '`' + worker.replace(/[\\`$]/g, c => '\\' + c) + '`';
    writeFileSync(serverFile, compact.code.replace(marker, () => literal));
    recordGraph(plugin, modules, manifest.name);
    rmSync('dist', { recursive: true, force: true });
    renameSync(path.join(plugin, 'dist'), 'dist');
    renameSync(path.join(plugin, '.client-meta.json'), '.client-meta.json');
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runBuild();
}
