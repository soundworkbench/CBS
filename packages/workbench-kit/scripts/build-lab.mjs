import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const root = resolve(import.meta.dirname, '..')
const outdir = resolve(root, 'dist/lab')
await build({
  absWorkingDir: root,
  entryPoints: { lab: 'lab/main.tsx' },
  outdir,
  bundle: true,
  platform: 'browser',
  format: 'iife',
  // The shared theme imports build-time Tailwind defaults. Only its native
  // CSS rules apply in the standalone host, which does not compile utilities.
  plugins: [{
    name: 'lab-native-theme',
    setup(builder) {
      builder.onResolve({ filter: /^tailwindcss\/theme\.css$/ }, () => ({
        path: 'theme.css', namespace: 'lab-theme',
      }))
      builder.onLoad({ filter: /.*/, namespace: 'lab-theme' }, () => ({ contents: '', loader: 'css' }))
    },
  }],
  define: { 'process.env.NODE_ENV': '"production"' },
  minifyIdentifiers: true,
  minifyWhitespace: true,
  legalComments: 'inline',
  logLevel: 'info',
})

await writeFile(resolve(outdir, 'index.html'), `<!doctype html>
<html lang="zh-CN" class="sw-shell-root sw-lab-root" data-theme="light" data-density="comfortable">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'">
  <title>共享组件实验室 · UI Component Lab</title>
  <link rel="icon" href="data:,">
  <link rel="stylesheet" href="./lab.css">
  <script defer src="./lab.js"></script>
</head>
<body><div id="lab"></div></body>
</html>
`)
