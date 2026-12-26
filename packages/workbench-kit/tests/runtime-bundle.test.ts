import { readFileSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'
import { build } from 'esbuild'
import ts from 'typescript'
import { expect, it } from 'vitest'
// @ts-expect-error Plain JavaScript, shared with the build scripts.
import { auditBundle as audit, host as hostNames, shared as sharedNames, ui as uiNames } from '../runtime.mjs'
import { sharedRuntime } from '../src/runtime'

const kitName = '@soundworkbench/workbench-kit'
const kit = sharedRuntime[kitName]
const host: string[] = hostNames
const shared: string[] = sharedNames
const ui: string[] = uiNames
const auditBundle: (slug: string, meta: object, bytes: number, provider?: string) => string[] = audit

it('provides the record components through the shell AMD runtime', () => {
  for (const name of [
    'HierarchyTreeTable', 'HeatmapMatrix', 'GanttTimeline', 'FormField', 'FormSection',
    'StageStepper', 'FilterBar', 'BulkActionBar', 'CollectionView', 'CollectionFilterRail', 'AllFiltersPanel', 'CategoryTreeSidebar', 'SavedViewsBar',
    'InlineStatusSelect', 'RecordCard', 'RecordCollectionView', 'StageKanbanBoard', 'TimelineList',
    'RecordDetailLayout', 'CollapsibleModuleCard', 'RecordDetailStepper', 'RecordQuickActions', 'RecordMiniMetrics',
    'RecordPropertyGroup', 'RecordFocusBanner', 'RecordRelatedGroup', 'RecordWorkflowAccordion',
    'RelatedRecordsSection',
    'InlineEditableTable', 'QuickFilterStrip', 'settleQuickFilters', 'PropertyGrid',
    'FieldDiffList', 'SignoffChecklist', 'ActivityComposer', 'AttachmentList', 'ComparisonMatrix',
    'RelationGraph', 'ParametricFilterBar', 'countActiveParametricFilters', 'summarizeParametricFilters',
  ] as const) {
    expect(kit[name], name).toBeTypeOf('function')
  }
})

interface KitValue {
  specifier: string
  /** `*` stands for a whole namespace, and nothing for an import without bindings. */
  name?: string
}

/** Every value a file takes from the kit, by import, re-export or literal `import()`. Types vanish and do not count. */
function kitValues(source: string, file = 'client.tsx'): KitValue[] {
  const found: KitValue[] = []
  const add = (specifier: ts.Node | undefined, names: readonly (string | undefined)[]) => {
    if (!specifier || !ts.isStringLiteralLike(specifier) || !(specifier.text === kitName || specifier.text.startsWith(kitName + '/'))) return
    for (const name of names) found.push({ specifier: specifier.text, name })
  }
  const named = (elements: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[]) =>
    elements.filter(element => !element.isTypeOnly).map(element => (element.propertyName ?? element.name).text)
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      if (!clause) add(node.moduleSpecifier, [undefined])
      else if (!clause.isTypeOnly) add(node.moduleSpecifier, [
        ...(clause.name ? ['default'] : []),
        ...(!clause.namedBindings ? [] : ts.isNamespaceImport(clause.namedBindings) ? ['*'] : named(clause.namedBindings.elements)),
      ])
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly) {
      add(node.moduleSpecifier, node.exportClause && ts.isNamedExports(node.exportClause) ? named(node.exportClause.elements) : ['*'])
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node.arguments[0], ['*'])
    // Only a dynamic import can sit deeper than a statement.
    if (dynamic) ts.forEachChild(node, visit)
  }
  const dynamic = /\bimport\s*\(/.test(source)
  ts.createSourceFile(file, source, ts.ScriptTarget.Latest).statements.forEach(visit)
  return found
}

/** What no AMD module supplies at run time, although the types resolve. */
function unprovided(values: readonly KitValue[]) {
  return values.filter(({ specifier, name }) => {
    // Replaced by the build wrapper of a plugin.
    if (specifier === kitName + '/chunk-loader') return false
    if (!ui.includes(specifier)) return true
    const provided = Reflect.get(sharedRuntime, specifier) as object | undefined
    return !provided || !!name && name !== '*' && Reflect.get(provided, name) === undefined
  }).map(({ specifier, name }) => name ? `${specifier}#${name}` : specifier)
}

it('provides every kit value imported by plugin clients', () => {
  const plugins = resolve(__dirname, '../../../plugins')
  const files = ts.sys.readDirectory(plugins, ['.ts', '.tsx'], [
    '**/__tests__/**', '**/tests/**', '**/test/**', '**/*.test.*', '**/*.spec.*', '**/*.d.ts',
  ], ['*/src/client/**/*'])
  let count = 0
  const missing: string[] = []
  for (const file of files) {
    // The shell is the provider and bundles the sources themselves.
    if (relative(plugins, file).startsWith('workbench-shell')) continue
    const source = readFileSync(file, 'utf8')
    if (!source.includes(kitName)) continue
    const values = kitValues(source, file)
    count += values.length
    missing.push(...unprovided(values).map(value => `${relative(plugins, file)}: ${value}`))
  }
  expect(count).toBeGreaterThan(100)
  expect(missing).toEqual([])
})

it('notices a plugin that takes values nobody provides', () => {
  const media = kitName + '/media'
  const check = (source: string) => unprovided(kitValues(source))
  expect(check(`import { FeedStream, type FeedMore } from '${media}'`)).toEqual([media + '#FeedStream'])
  expect(check(`import * as feed from '${media}'`)).toEqual([media + '#*'])
  expect(check(`import '${media}'; import '${media}.css'`)).toEqual([media, media + '.css'])
  expect(check(`export { FeedCard as Card } from '${media}'; export * from '${media}'`)).toEqual([media + '#FeedCard', media + '#*'])
  expect(check(`const load = () => import('${media}')`)).toEqual([media + '#*'])
  // The source barrel has it and its types resolve, but the AMD module of that name does not.
  expect(check(`import { Button, FeedStream } from '${kitName}'`)).toEqual([kitName + '#FeedStream'])
  expect(check(`import { FeedStream } from '${kitName}/patterns'`)).toEqual([kitName + '/patterns#FeedStream'])

  expect(check(`import type { FeedMore } from '${media}'; import { type FeedAnchor } from '${media}'; export type { MediaRef } from '${media}'`)).toEqual([])
  expect(check(`import { Button } from '${kitName}/patterns'; import { loadPluginChunk } from '${kitName}/chunk-loader'`)).toEqual([])
  expect(check(`// import { FeedStream } from '${media}'`)).toEqual([])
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

it('code-splits GanttTimeline and gantt-cpm out of the CollectionView entry chunk while keeping records export intact', async () => {
  const split = await build({
    stdin: {
      resolveDir: resolve(__dirname, '../src'),
      contents: "export { CollectionView } from './collection-view'",
    },
    bundle: true, write: false, metafile: true, splitting: true, format: 'esm', outdir: 'dist', packages: 'external',
  })
  const outputs = Object.entries(split.metafile.outputs)
  const entry = outputs.find(([, output]) => output.exports.includes('CollectionView'))?.[1]
  expect(entry).toBeTruthy()
  const entryInputs = Object.keys(entry!.inputs)
  expect(entryInputs.some(path => path.endsWith('gantt-timeline.tsx'))).toBe(false)
  expect(entryInputs.some(path => path.endsWith('gantt-cpm.ts'))).toBe(false)
  const lazyChunk = outputs.find(([, output]) => Object.keys(output.inputs).some(path => path.endsWith('gantt-timeline.tsx')))?.[1]
  expect(lazyChunk).toBeTruthy()
  expect(Object.keys(lazyChunk!.inputs).some(path => path.endsWith('gantt-cpm.ts'))).toBe(true)

  const recordsGantt = await build({
    stdin: {
      resolveDir: __dirname,
      contents: "export { GanttTimeline } from '@soundworkbench/workbench-kit/records'",
    },
    bundle: true, write: false, metafile: true, format: 'esm', external: ['react', 'react-dom', 'lucide-react'],
  })
  const [recordsOutput] = Object.values(recordsGantt.metafile.outputs)
  expect(recordsOutput!.exports).toEqual(['GanttTimeline'])
  expect(Object.keys(recordsOutput!.inputs).some(path => path.endsWith('gantt-timeline.tsx'))).toBe(true)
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
    'saved-views-bar.tsx', 'inline-editable-table.tsx', 'quick-filter-strip.tsx', 'property-grid.tsx', 'field-diff.tsx',
    'signoff-checklist.tsx', 'activity-composer.tsx', 'attachments.tsx', 'comparison-matrix.tsx', 'gantt-timeline.tsx',
    'relation-graph.tsx', 'parametric-filter-bar.tsx',
  ]))
  expect(inputs.filter(path => /records\.tsx$/.test(path))).toEqual([])
  expect(inputs.filter(path => /split-triage-inbox\.tsx$/.test(path))).toEqual([])
  expect(inputs.filter(path => /quote-line-editor\.tsx$/.test(path))).toEqual([])
  const css = outputs.find(([name]) => name.endsWith('.css'))![1]
  expect(Object.keys(css.inputs).map(path => basename(path))).toEqual(expect.arrayContaining([
    'records.css', 'collection-view.css', 'parametric-filter-bar.css',
  ]))
})

const mediaFiles = /\/(?:media\.ts|media-primitives\.tsx|feed-stream\.tsx|feed-rail\.tsx|media-cards\.tsx|use-card-open\.ts|media-feed\.css)$/
async function bundle(contents: string, external?: string[]) {
  const result = await build({
    stdin: { resolveDir: __dirname, contents },
    bundle: true, write: false, metafile: true, format: 'esm', outdir: 'dist', ...(external ? { external } : { packages: 'bundle' }),
  })
  const outputs = Object.values(result.metafile.outputs)
  return {
    meta: result.metafile,
    // What is left after unused modules are dropped.
    media: outputs.flatMap(output => Object.keys(output.inputs)).filter(path => mediaFiles.test('/' + path)).map(path => basename(path)),
    imports: outputs.flatMap(output => output.imports).filter(entry => entry.external).map(entry => entry.path),
    bytes: outputs.reduce((sum, output) => sum + output.bytes, 0),
  }
}

it('leaves feeds and picture cards out of the shell until they get a provider of their own', async () => {
  const shell = await bundle("export { Button } from '../src/index'; export { sharedRuntime } from '../src/runtime'",
    ['react', 'react-dom', 'ag-grid-community', 'ag-grid-react', 'ag-charts-community'])
  expect(shell.media).toEqual([])
  const sharedQuickFilterExports = new Set(['QuickFilterStrip', 'settleQuickFilters'])
  const names = Object.keys(await import('../src/media')).filter(name => !sharedQuickFilterExports.has(name))
  for (const [id, provided] of Object.entries(sharedRuntime)) {
    if (id.startsWith(kitName)) expect(names.filter(name => Object.hasOwn(provided, name)), id).toEqual([])
  }
  // Follows the imports, since one stylesheet brings in the next.
  const seen = new Set<string>()
  function follow(file: string) {
    if (seen.has(file)) return
    seen.add(file)
    for (const [, path] of readFileSync(file, 'utf8').matchAll(/@import\s+["'](\.[^"']+)["']/g)) follow(resolve(dirname(file), path!))
  }
  follow(resolve(__dirname, '../../../plugins/workbench-shell/src/client/styles.css'))
  expect(seen.size).toBeGreaterThan(5)
  expect([...seen].filter(file => mediaFiles.test(file))).toEqual([])
})

it('resolves the media entry by its package name, with nothing internal in it', async () => {
  const entry = await bundle(`export * from '${kitName}/media'; import '${kitName}/media.css'`, ['react', 'react-dom', 'lucide-react'])
  expect(entry.media).toEqual(expect.arrayContaining(['media.ts', 'feed-stream.tsx', 'feed-rail.tsx', 'media-feed.css']))
  expect(Object.keys(await import('../src/media')).sort()).toEqual([
    'FeedAction', 'FeedCard', 'FeedCover', 'FeedFilterRail', 'FeedLayout', 'FeedStream', 'HighlightTerms', 'MediaCacheProvider', 'MediaCardGrid', 'MediaThumbnail',
    'QuickFilterStrip', 'SourceAvatar', 'VisualEntityCard', 'distinctSummary', 'formatSpec', 'isCoverSize', 'settleQuickFilters',
  ])
})

it('keeps a plugin from shipping the media entry, linked or inlined', async () => {
  const contents = `export { FeedStream } from '${kitName}/media'`
  // Linked: the wrapper of the plugin build accepts the names in `host` and `shared` only.
  const linked = await bundle(contents, [...host, ...shared])
  expect(linked.imports.filter(name => ![...host, ...shared].includes(name))).toEqual([kitName + '/media'])
  // Inlined: the audit of every plugin bundle turns it down.
  const inlined = await bundle(contents, ['react', 'react-dom'])
  expect(inlined.media).toContain('feed-stream.tsx')
  expect(auditBundle('insights', inlined.meta, inlined.bytes)).toContain('embedded-runtime')
})

it('allows up to 1024 KiB for workbench-shell and rejects larger bundles', () => {
  expect(auditBundle('workbench-shell', { inputs: {} }, 1024 * 1024, 'shell')).toEqual([])
  expect(auditBundle('workbench-shell', { inputs: {} }, 1024 * 1024 + 1, 'shell')).toEqual(['bundle-budget'])
})
