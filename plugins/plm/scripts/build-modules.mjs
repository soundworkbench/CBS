import { rmSync } from 'node:fs';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

rmSync(new URL('../module-build/', import.meta.url), { recursive: true, force: true });
const modules = [
  'ipd', 'gtm', 'insight-actions', 'intel-intake', 'access-control', 'part-selector', 'defect-feishu',
  'bom-rollup', 'bom-substitute', 'capacity-baseline', 'collab-ops',
  'commercial-loop', 'draft-ebom', 'drawing-diff', 'ecn-impact',
  'dfmea-lab', 'doc-rma-pilot', 'drawing-pkg', 'firmware-bom', 'parametric-lib', 'part-master',
  'wave2-ops', 'cbb-trl-score', 'ipd-ops', 'power-ux', 'workbox',
];

// Check standalone entry points as well as the integrated plugin bundle.
for (const layer of ['client', 'server']) {
  const entryPoints = modules.map(name => `src/${layer}/${name}/index.ts`);
  if (layer === 'client') entryPoints.push('src/client/ai-prereview/index.ts');
  else entryPoints.push('src/server/part-selector/actions.ts', 'src/server/parametric-lib/si-unit-parser.ts');
  await build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    entryPoints,
    outbase: `src/${layer}`,
    outdir: `module-build/${layer}`,
    platform: layer === 'server' ? 'node' : 'browser',
    format: layer === 'server' ? 'cjs' : 'esm',
    packages: 'external',
    bundle: true,
    logLevel: 'info',
  });
}
