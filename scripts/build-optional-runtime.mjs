import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { lazy, auditBundle } from '../packages/workbench-kit/runtime.mjs';

// Release assets live outside plugin tarballs. The host maps AMD IDs in each
// group to this one file, and requests it only when a consumer needs it.
const group = process.argv[2];
if (!Object.hasOwn(lazy, group)) throw new Error('Expected grid or charts');
const ids = lazy[group];
const deps = group === 'grid' ? ['react', 'react-dom'] : [];
const result = await build({
  stdin: {
    contents: ids.map(id => 'exports[' + JSON.stringify(id) + ']=require(' + JSON.stringify(id) + ');').join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true, minify: true, format: 'cjs', platform: 'browser', target: 'es2020',
  external: deps, metafile: true, write: false,
  plugins: [{ name: 'jsx', setup(b) {
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: createRequire(import.meta.url).resolve('react/jsx-runtime') }));
  } }],
  define: { 'process.env.NODE_ENV': '"production"' },
});
for (const output of Object.values(result.metafile.outputs)) {
  for (const item of output.imports) if (item.external && !deps.includes(item.path)) throw new Error(item.path);
}
const key = JSON.stringify('@soundworkbench/runtime-' + group);
const js = [
  'define(' + key + ',' + JSON.stringify(deps) + ',function(){',
  'var args=arguments,exports={},module={exports:exports};',
  'function require(id){return args[' + JSON.stringify(deps) + '.indexOf(id)];}',
  result.outputFiles[0].text,
  'return module.exports;});',
  ...ids.map(id => 'define(' + JSON.stringify(id) + ',[' + key + '],function(r){return r[' + JSON.stringify(id) + '];});'),
].join('\n');
const issues = auditBundle(group, result.metafile, Buffer.byteLength(js), group);
if (issues.length) throw new Error(issues.join(', '));
await mkdir('dist/runtime', { recursive: true });
await writeFile(join('dist/runtime', group + '.js'), js);
console.log(group, Buffer.byteLength(js), 'bytes');
