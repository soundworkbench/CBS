import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { buttonVariants } from '../src/controls'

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
  expect(contentCss).toMatch(/\.sw-table-frame table\s*\{[^}]*font-size:\s*var\(--sw-fs-body,\s*13px\);\s*line-height:\s*var\(--sw-lh-body,\s*18px\);/)
  expect(contentCss).toMatch(/\.sw-table-frame td\s*\{\s*height:\s*var\(--sw-row-height,\s*36px\);\s*\}/)
  expect(contentCss).toMatch(/\.sw-card\s*\{[^}]*padding:\s*var\(--sw-card-pad,\s*16px\);/)
  expect(contentCss).toMatch(/\.sw-stat-value\s*\{[^}]*font-size:\s*var\(--sw-fs-kpi,\s*22px\);/)
  expect(controlsCss).toMatch(/height:\s*32px;[^}]*font-size:\s*13px;\s*line-height:\s*18px;/)
  expect(collectionCss).toMatch(/\.sw-ct\s*\{[^}]*--sw-ct-row:\s*var\(--sw-tree-row-height,\s*30px\);/)
})

it('declares all single-source visual scale tokens and Tailwind text-sm remapping in theme.css', () => {
  const themeInline = theme.match(/@theme inline\s*\{([^{}]*)\}/)?.[1]
  const light = theme.match(/^:is\(\.sw-shell-root, \.sw-workbench-root, \.sw-bootstrap\)\s*\{([^{}]*)\}/m)?.[1]
  expect(themeInline).toContain('--text-sm: var(--sw-fs-body);')
  expect(themeInline).toContain('--text-sm--line-height: var(--sw-lh-body);')

  for (const declaration of [
    '--sw-fs-meta: 12px;',
    '--sw-lh-meta: 16px;',
    '--sw-fs-body: 13px;',
    '--sw-lh-body: 18px;',
    '--sw-fs-section: 14px;',
    '--sw-lh-section: 20px;',
    '--sw-fs-page: 18px;',
    '--sw-lh-page: 26px;',
    '--sw-fs-prose: 14px;',
    '--sw-lh-prose: 22px;',
    '--sw-fs-kpi: 22px;',
    '--sw-lh-kpi: 28px;',
    '--sw-sidebar-width: 200px;',
    '--sw-sidebar-width-icon: 52px;',
    '--sw-page-pad-y: 16px;',
    '--sw-page-pad-x: 20px;',
    '--sw-card-pad: 16px;',
    '--sw-section-gap: 14px;',
    '--sw-row-height: 36px;',
    '--sw-nav-row-height: 28px;',
    '--sw-tree-row-height: 30px;',
    '--sw-control-height: 32px;',
    '--sw-detail-left-w: 252px;',
    '--sw-detail-right-w: 268px;',
    '--sw-dur-fast: 140ms;',
    '--sw-dur-base: 200ms;',
  ]) {
    expect(light, declaration).toContain(declaration)
  }

  const recordsCss = styles.find(style => style.file === 'records.css')!.css
  expect(recordsCss).toContain('var(--sw-detail-left-w, 252px)')
  expect(recordsCss).toContain('var(--sw-detail-right-w, 268px)')
})

it('aligns lab showcase tabs and subnav optically at 13px and removes dead compact rules', () => {
  const labCss = readFileSync(join(__dirname, '../lab/samples.css'), 'utf8')
  expect(labCss).not.toMatch(/\[data-density="compact"\]/)
  expect(labCss).toMatch(/\.lab-tabs\s*\{[^}]*gap:\s*16px;/s)
  expect(labCss).toMatch(/\.lab-tab\s*\{[^}]*padding:\s*8px 0;[^}]*font-size:\s*var\(--sw-fs-body,\s*13px\);[^}]*line-height:\s*var\(--sw-lh-body,\s*18px\);/s)
  expect(labCss).toMatch(/\.lab-subnav\s*\{[^}]*margin-inline-start:\s*-10px;/s)
  expect(labCss).toMatch(/\.lab-subnav a\s*\{[^}]*padding:\s*4px 10px;[^}]*font-size:\s*var\(--sw-fs-body,\s*13px\);[^}]*line-height:\s*var\(--sw-lh-body,\s*18px\);/s)
  expect(labCss).toMatch(/\.sw-showcase-heading h2,\s*\.sw-showcase-limits h2,\s*\.sw-showcase-grid :is\(h2, h3\)\s*\{[^}]*font-size:\s*var\(--sw-fs-section,\s*14px\);[^}]*line-height:\s*var\(--sw-lh-section,\s*20px\);/s)
  expect(labCss).toMatch(/\.sw-stat-value\s*\{\s*font-size:\s*var\(--sw-fs-kpi,\s*22px\);\s*line-height:\s*var\(--sw-lh-kpi,\s*28px\);/)
  expect(labCss).toContain('--sw-record-detail-height: min(640px, calc(100dvh - 210px));')
})

it('uses 13px/18px typography in dropdown menu items and lg buttons without text-sm', () => {
  const dropdownSrc = readFileSync(join(__dirname, '../src/ui/dropdown-menu.tsx'), 'utf8')
  expect(dropdownSrc).not.toContain('text-sm')
  expect(dropdownSrc.match(/text-\[13px\] leading-\[18px\]/g)).toHaveLength(4)

  const lgClasses = buttonVariants({ size: 'lg' })
  expect(lgClasses).toContain('text-[13px]')
  expect(lgClasses).toContain('leading-[18px]')
  expect(lgClasses).not.toContain('text-sm')
})

it('uses viewport-relative max-height instead of 34rem/720px caps for triage, sticky tables, and gantt', () => {
  const recordsCss = styles.find(style => style.file === 'records.css')!.css
  const contentCss = styles.find(style => style.file === 'content.css')!.css
  const interactionCss = styles.find(style => style.file === 'interaction.css')!.css

  expect(recordsCss).not.toContain('34rem')
  expect(recordsCss).toMatch(/\.sw-rc-triage-items,\s*\.sw-rc-triage-body\s*\{[^}]*max-height:\s*var\(--sw-triage-max-height,\s*calc\(100dvh - 196px\)\);[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;/s)

  expect(contentCss).not.toContain('720px')
  expect(contentCss).toMatch(/\.sw-table-frame\[data-sticky-header\]\s*\{[^}]*max-height:\s*var\(--sw-table-max-height,\s*calc\(100dvh - 220px\)\);/s)

  expect(interactionCss).not.toContain('720px')
  expect(interactionCss).toMatch(/\.sw-rc-gantt \.sw-rc-gantt-scroll\s*\{[^}]*max-height:\s*var\(--sw-gantt-max-height,\s*calc\(100dvh - 220px\)\);/s)
})
