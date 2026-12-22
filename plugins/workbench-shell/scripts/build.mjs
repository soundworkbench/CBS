import path from 'node:path';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { buildWorkbenchPlugin } from '../../../scripts/build-workbench-plugin.mjs';

// Keep repeated CSS declarations as shared string literals. Joining them once
// preserves the original cascade, including nested rules and media queries.
function shellStyleModule(css) {
  const parts = css.split(/(:is\(\.sw-shell-root,\.sw-workbench-root\)|\.sw-shell-root |[^{};]+[;{}])/);
  const counts = new Map();
  for (const part of parts) counts.set(part, (counts.get(part) ?? 0) + 1);
  const names = new Map();
  for (const [part, count] of counts) {
    if (count >= 3 && part.length >= 12) names.set(part, 'style' + names.size);
  }
  const declarations = Array.from(names, ([part, name]) => 'const ' + name + '=' + JSON.stringify(part) + ';');
  const values = parts.filter(Boolean).map(part => names.get(part) ?? JSON.stringify(part));
  return declarations.join('\n') + 'export default [' + values.join(',') + '].join("");';
}

const metadata = await buildWorkbenchPlugin(import.meta.url, {
  scope: '.sw-shell-root',
  useRouter: true,
  styleModule: shellStyleModule,
  clientChunkLoader: './dialog-loader',
  cssModule: '@workbench-shell/style',
  variables: {
    accent: '--sw-accent', accentSoft: '--sw-accent-soft', surface: '--sw-surface',
    mutedSurface: '--sw-muted-surface', text: '--sw-text', mutedText: '--sw-muted-text', border: '--sw-border',
  },
});

const directory = fileURLToPath(new URL('..', import.meta.url));
const entries = ['registration', 'server-registry', 'browser-registry'].map((name) => 'src/shared/' + name + '.ts');
const shared = await build({
  absWorkingDir: directory, metafile: true, entryPoints: entries, outdir: 'dist/shared', bundle: true,
  platform: 'neutral', mainFields: ['module', 'main'], format: 'cjs', target: 'es2020',
});
const require = createRequire(import.meta.url);
// The server registry bundles the kit's pure blueprint gate. Keep implementation
// declarations out of the public shared entry points and the distribution.
const types = await mkdtemp(path.join(tmpdir(), 'shell-types-'));
try {
  execFileSync(process.execPath, [
    require.resolve('typescript/bin/tsc'), '--declaration', '--emitDeclarationOnly', '--strict',
    '--target', 'ES2022', '--moduleResolution', 'Bundler', '--module', 'ESNext', '--jsx', 'react',
    '--skipLibCheck', '--rootDir', '../..', '--outDir', types, ...entries,
  ], { cwd: directory, stdio: 'inherit' });
  for (const entry of [...entries, 'src/shared/registry.ts']) {
    const name = path.basename(entry, '.ts') + '.d.ts';
    await copyFile(path.join(types, 'plugins/workbench-shell/src/shared', name), path.join(directory, 'dist/shared', name));
  }
} finally {
  await rm(types, { recursive: true, force: true });
}

const notices = await readFile(new URL('../../../packages/workbench-kit/THIRD_PARTY_NOTICES.md', import.meta.url), 'utf8');
if (!(await readFile(new URL('../LICENSE', import.meta.url), 'utf8')).endsWith(notices)) {
  throw new Error('Refresh the bundled kit notices in the shell LICENSE');
}

// Check every dependency contributing bytes to any distributed JS entry,
// including shared exports and the JSX runtime bundled alongside host React.
const runtime = notices.split('## Test and development additions')[0];
const packages = new Set();
for (const metafile of [...metadata, shared.metafile]) {
  for (const output of Object.values(metafile.outputs)) {
    for (const [input, { bytesInOutput }] of Object.entries(output.inputs)) {
      const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
      if (match && bytesInOutput) packages.add(path.resolve(directory, match[1]));
    }
  }
}
for (const folder of packages) {
  const { name, version } = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8'));
  if (!runtime.includes('| ' + name + ' | ' + version + ' |')) {
    throw new Error('Missing runtime notice for ' + name + '@' + version);
  }
  if (name === 'react' || name === 'zod') {
    const license = await readFile(path.join(folder, 'LICENSE'), 'utf8');
    if (!notices.includes(license.trim())) throw new Error('Missing bundled license for ' + name);
  }
}
if (!packages.size) throw new Error('Missing bundled dependency metadata');
console.log('Verified runtime notices for ' + packages.size + ' bundled dependencies');
