import { readFileSync } from 'node:fs'
import { basename, relative, resolve } from 'node:path'
import { build } from 'esbuild'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { sharedRuntime } from '../src/runtime'

const kitName = '@soundworkbench/workbench-kit'
const kit = sharedRuntime[kitName]

it('provides the record components through the shell AMD runtime', () => {
  for (const name of [
    'HierarchyTreeTable', 'HeatmapMatrix', 'FormField', 'FormSection',
    'StageStepper', 'FilterBar', 'BulkActionBar', 'CollectionView', 'CategoryTreeSidebar', 'SavedViewsBar',
  ] as const) {
    expect(kit[name], name).toBeTypeOf('function')
  }
})

it('provides every named kit value imported by plugin clients', () => {
  const plugins = resolve(__dirname, '../../../plugins')
  const files = ts.sys.readDirectory(plugins, ['.ts', '.tsx'], [
    '**/__tests__/**', '**/tests/**', '**/test/**', '**/*.test.*', '**/*.spec.*', '**/*.d.ts',
  ], ['*/src/client/**/*'])
  const imports = new Map<string, string>()
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    if (!source.includes(kitName)) continue
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest)
    for (const node of tree.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier)
        || node.moduleSpecifier.text !== kitName || node.importClause?.isTypeOnly) continue
      const bindings = node.importClause?.namedBindings
      if (!bindings || !ts.isNamedImports(bindings)) continue
      for (const specifier of bindings.elements) {
        if (specifier.isTypeOnly) continue
        const name = (specifier.propertyName ?? specifier.name).text
        imports.set(name, relative(plugins, file))
      }
    }
  }

  expect(imports.size).toBeGreaterThan(0)
  const missing = [...imports].filter(([name]) => !Object.hasOwn(kit, name) || Reflect.get(kit, name) === undefined)
  expect(missing).toEqual([])
})

it('bundles a named Gantt import from the package without pulling in record cards', async () => {
  const result = await build({
    stdin: {
      resolveDir: __dirname,
      contents: "export { GanttTimeline } from '@soundworkbench/workbench-kit'",
    },
    bundle: true, write: false, metafile: true, format: 'esm', external: ['react', 'react-dom', 'lucide-react'],
  })
  const [output] = Object.values(result.metafile.outputs)
  expect(output!.exports).toEqual(['GanttTimeline'])
  const inputs = Object.keys(output!.inputs)
  expect(inputs.some(path => path.endsWith('gantt-timeline.tsx'))).toBe(true)
  expect(inputs.some(path => path.endsWith('/records.tsx'))).toBe(false)
})

it('keeps explicit styles but excludes unused records from a shell-style bundle', async () => {
  const result = await build({
    stdin: {
      resolveDir: resolve(__dirname, '../src'),
      contents: `
        export { Button } from './index'
        export { sharedRuntime } from './runtime'
        import './records.css'
      `,
    },
    bundle: true, write: false, metafile: true, packages: 'external', outdir: 'dist',
  })
  const outputs = Object.entries(result.metafile.outputs)
  const js = outputs.find(([name]) => name.endsWith('.js'))![1]
  const inputs = Object.keys(js.inputs)
  expect(inputs.map(path => basename(path))).toEqual(expect.arrayContaining([
    'controls.tsx', 'record-controls.tsx', 'collection-primitives.tsx', 'collection-view.tsx', 'category-tree-sidebar.tsx',
    'saved-views-bar.tsx',
  ]))
  expect(inputs.filter(path => /(?:records|gantt-timeline)\.tsx$/.test(path))).toEqual([])
  expect(inputs.filter(path => /activity-composer\.tsx$/.test(path))).toEqual([])
  expect(inputs.filter(path => /(?:comparison-matrix|split-triage-inbox)\.tsx$/.test(path))).toEqual([])
  expect(inputs.filter(path => /(?:quote-line-editor|relation-graph)\.tsx$/.test(path))).toEqual([])
  const css = outputs.find(([name]) => name.endsWith('.css'))![1]
  expect(Object.keys(css.inputs).map(path => basename(path))).toEqual(expect.arrayContaining([
    'records.css', 'collection-view.css',
  ]))
})

it('leaves feeds and picture cards out of the shell until they get a provider of their own', async () => {
  const own = ['media.ts', 'media-primitives.tsx', 'feed-stream.tsx', 'media-cards.tsx', 'quick-filter-strip.tsx', 'use-card-open.ts']
  async function inputs(contents: string) {
    const result = await build({
      stdin: { resolveDir: resolve(__dirname, '../src'), contents },
      bundle: true, write: false, metafile: true, packages: 'external', format: 'esm',
    })
    return Object.keys(Object.values(result.metafile.outputs)[0]!.inputs).map(path => basename(path)).filter(name => own.includes(name))
  }
  expect(await inputs("export { Button } from './index'; export { sharedRuntime } from './runtime'")).toEqual([])
  expect(await inputs("export { FeedStream, FeedCard } from './media'")).toEqual(expect.arrayContaining(['feed-stream.tsx']))
  for (const file of ['../src/patterns.css', '../src/records.css', '../../../plugins/workbench-shell/src/client/styles.css']) {
    expect(readFileSync(resolve(__dirname, file), 'utf8'), file).not.toContain('media-feed.css')
  }
})
