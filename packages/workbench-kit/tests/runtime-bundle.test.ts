import { resolve } from 'node:path'
import { build } from 'esbuild'
import { expect, it } from 'vitest'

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
  expect(inputs.some(path => path.endsWith('controls.tsx'))).toBe(true)
  expect(inputs.filter(path => /(?:records|gantt-timeline)\.tsx$/.test(path))).toEqual([])
  expect(inputs.filter(path => /(?:saved-views-bar|activity-composer)\.tsx$/.test(path))).toEqual([])
  expect(outputs.some(([name, file]) => name.endsWith('.css') && file.bytes > 0)).toBe(true)
})
