import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const src = join(__dirname, '../src')
const styles = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter(file => file.endsWith('.css'))
  .map(file => ({ file, css: readFileSync(join(src, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '') }))
const theme = styles.find(style => style.file === 'theme.css')!.css
const hostTokens = new Set([
  '--sw-surface', '--sw-muted-surface', '--sw-text', '--sw-muted-text', '--sw-border',
  '--sw-accent', '--sw-accent-soft', '--sw-hover', '--sw-danger', '--sw-warning', '--sw-shadow', '--sw-backdrop',
])

function declaredTokens(css: string) {
  return new Set(Array.from(css.matchAll(/(--sw-[\w-]+)\s*:/g), match => match[1]!))
}

it('leaves the host palette intact across shared styles and nested workbenches', () => {
  for (const { file, css } of styles) {
    expect([...declaredTokens(css)].filter(token => hostTokens.has(token)), file).toEqual([])
    if (file !== 'theme.css') expect(css, file).not.toMatch(/--sw-success\s*:/)
  }
})

it('defines success only on the shared light and dark theme roots', () => {
  const light = theme.match(/^:is\(\.sw-shell-root, \.sw-workbench-root, \.sw-bootstrap\)\s*\{([^{}]*)\}/m)?.[1]
  const dark = theme.match(/^:is\(\.sw-shell-root, \.sw-workbench-root, \.sw-bootstrap\):is\(\[data-theme="dark"\], \.dark\)[^{}]*\{([^{}]*)\}/m)?.[1]
  expect(light).toContain('--sw-success: hsl(157 76% 28%);')
  expect(dark).toContain('--sw-success: hsl(154 54% 66%);')
  expect(theme.match(/--sw-success\s*:/g)).toHaveLength(2)
})

it('resolves every required shared CSS token without the lab palette', () => {
  const themeTokens = declaredTokens(theme)
  const controls = declaredTokens(styles.find(style => style.file === 'controls.css')!.css)
  for (const { file, css } of styles) {
    const local = declaredTokens(css)
    // Gantt positions are set inline. Primitives share the foreground alias from controls.
    if (file === 'records.css') {
      local.add('--sw-gantt-date')
      local.add('--sw-gantt-today')
    }
    if (file === 'primitives.css' && controls.has('--sw-primary-fg')) local.add('--sw-primary-fg')
    const required = new Set(Array.from(css.matchAll(/var\(\s*(--sw-[\w-]+)\s*\)/g), match => match[1]!))
    const missing = [...required].filter(token =>
      !hostTokens.has(token) && !themeTokens.has(token) && !local.has(token))
    expect(missing, file).toEqual([])
  }
})

it('uses the unmodified host accent for primary actions and the sidebar team mark', () => {
  for (const token of ['primary', 'sidebar-primary']) {
    const declarations = theme.matchAll(new RegExp(`--${token}\\s*:\\s*([^;}]+)`, 'g'))
    const values = Array.from(declarations, match => match[1]!.trim())
    expect(values.length).toBeGreaterThan(0)
    expect(new Set(values)).toEqual(new Set(['var(--sw-accent)']))
  }
})

it('enforces the single 13px high-density scale with no 11px micro-text or dual density overrides', () => {
  for (const { file, css } of styles) {
    expect(css, file).not.toMatch(/font-size:\s*11px/)
    expect(css, file).not.toMatch(/\[data-density="compact"\]/)
  }
  const contentCss = styles.find(style => style.file === 'content.css')!.css
  const controlsCss = styles.find(style => style.file === 'controls.css')!.css
  const collectionCss = styles.find(style => style.file === 'collection-view.css')!.css
  expect(contentCss).toMatch(/\.sw-table-frame table\s*\{[^}]*font-size:\s*13px;\s*line-height:\s*18px;/)
  expect(contentCss).toMatch(/\.sw-table-frame td\s*\{\s*height:\s*36px;\s*\}/)
  expect(contentCss).toMatch(/\.sw-card\s*\{[^}]*padding:\s*16px;/)
  expect(contentCss).toMatch(/\.sw-stat-value\s*\{[^}]*font-size:\s*22px;/)
  expect(controlsCss).toMatch(/height:\s*32px;[^}]*font-size:\s*13px;\s*line-height:\s*18px;/)
  expect(collectionCss).toMatch(/\.sw-ct\s*\{[^}]*--sw-ct-row:\s*30px;/)
})
