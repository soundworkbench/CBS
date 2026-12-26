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
  const light = theme.match(/^:is\(\.sw-shell-root, \.sw-workbench-root, \.sw-bootstrap\)\s*\{([^{}]*)\}/m)?.[1] ?? ''
  const dark = theme.match(/^:is\(\.sw-shell-root, \.sw-workbench-root, \.sw-bootstrap\):is\(\[data-theme="dark"\], \.dark\)[^{}]*\{([^{}]*)\}/m)?.[1] ?? ''
  expect(light).toContain('--primary: var(--sw-accent);')
  expect(light).toContain('--sidebar-primary: var(--sw-accent);')
  expect(dark).toContain('--primary: var(--sw-accent, #9D8EFF);')
  expect(dark).toContain('--ring: var(--sw-accent, #9D8EFF);')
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
    '--sw-sidebar-width: 176px;',
    '--sw-sidebar-width-icon: 52px;',
    '--sw-page-pad-y: 16px;',
    '--sw-page-pad-x: 20px;',
    '--sw-card-pad: 16px;',
    '--sw-section-gap: 14px;',
    '--sw-row-height: 36px;',
    '--sw-nav-row-height: 28px;',
    '--sw-tree-row-height: 30px;',
    '--sw-control-height: 32px;',
    '--sw-detail-left-w: 256px;',
    '--sw-detail-right-w: 272px;',
    '--sw-dur-fast: 140ms;',
    '--sw-dur-base: 200ms;',
  ]) {
    expect(light, declaration).toContain(declaration)
  }

  const recordsCss = styles.find(style => style.file === 'records.css')!.css
  expect(recordsCss).toContain('var(--sw-detail-left-w, 256px)')
  expect(recordsCss).toContain('var(--sw-detail-right-w, 272px)')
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

it('enforces CBS 2.0 L0-L3 surface denoising tokens, underline tabs, frameless tables/stats, flat controls, and soft alerts', () => {
  const patternsCss = styles.find(style => style.file === 'patterns.css')!.css
  const controlsCss = styles.find(style => style.file === 'controls.css')!.css
  const contentCss = styles.find(style => style.file === 'content.css')!.css
  const primitivesCss = styles.find(style => style.file === 'primitives.css')!.css
  const interactionCss = styles.find(style => style.file === 'interaction.css')!.css

  // 1. theme.css: flat card shadow, hairline token, dark accent fallback
  expect(theme).toContain('--shadow-card: none;')
  expect(theme).toContain('--sw-hairline: color-mix(in srgb, var(--sw-text, hsl(228 26% 13%)) 7%, transparent);')

  // 2. patterns.css: tokenized page-shell, underline page tabs, separated view-mode toggle without inset shadow
  expect(patternsCss).toMatch(/\.sw-page-shell\s*\{[^}]*gap:\s*var\(--sw-section-gap,\s*14px\);[^}]*padding:\s*var\(--sw-page-pad-y,\s*16px\)\s+var\(--sw-page-pad-x,\s*20px\);/s)
  expect(patternsCss).toMatch(/\.sw-tabs\s*\{[^}]*display:\s*flex;[^}]*width:\s*100%;[^}]*height:\s*auto;[^}]*padding:\s*0;[^}]*gap:\s*18px;[^}]*border-radius:\s*0;[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;[^}]*border-bottom:\s*1px solid var\(--sw-hairline,\s*var\(--sw-border\)\);/s)
  expect(patternsCss).toMatch(/\.sw-tabs > button\[role="tab"\]\s*\{[^}]*padding:\s*7px 2px 9px;[^}]*border-radius:\s*0;/s)
  expect(patternsCss).toMatch(/\.sw-tabs > button\[role="tab"\]\[aria-selected="true"\]\s*\{[^}]*background:\s*transparent;\s*box-shadow:\s*none;\s*color:\s*var\(--sw-text\);\s*font-weight:\s*600;/s)
  expect(patternsCss).toMatch(/\.sw-tabs > button\[role="tab"\]\[aria-selected="true"\]::after\s*\{[^}]*bottom:\s*0;[^}]*height:\s*2px;[^}]*background:\s*var\(--primary,\s*var\(--sw-accent\)\);/s)
  expect(patternsCss).toMatch(/\.sw-view-mode-toggle\s*\{[^}]*background:\s*var\(--sw-track,\s*var\(--sw-hover\)\);[^}]*box-shadow:\s*none;/s)
  expect(patternsCss).toMatch(/\.sw-view-mode-btn\[data-active="true"\]\s*\{[^}]*box-shadow:\s*none;/s)
  expect(patternsCss).not.toContain('inset 0 1px 2px')

  // 3. controls.css: flat controls, preserved input borders, L1 restrained secondary badge
  expect(controlsCss).toMatch(/:is\(\[data-slot="input"\], \[data-slot="textarea"\], \[data-slot="button"\], \[data-slot="select-trigger"\]\)\s*\{[^}]*border:\s*1px solid var\(--sw-input\);[^}]*box-shadow:\s*none;/s)
  expect(controlsCss).toMatch(/&\[data-variant="default"\]\s*\{\s*box-shadow:\s*none;\s*\}/)
  expect(controlsCss).toMatch(/\[data-slot="badge"\]\[data-variant="secondary"\]\s*\{[^}]*background:\s*var\(--sw-status-l1-bg,[^;]+;[^}]*border-color:\s*var\(--sw-status-l1-border,[^;]+;[^}]*color:\s*var\(--sw-status-l1-text,[^;]+;/s)

  // 4. content.css & primitives.css: flat card, frameless table, frameless stat strip, L3 tooltip shadow, borderless chart empty
  expect(contentCss).toMatch(/\.sw-card\s*\{[^}]*box-shadow:\s*var\(--shadow-card,\s*none\);/s)
  expect(contentCss).toMatch(/\.sw-table-frame\s*\{\s*overflow-x:\s*auto;\s*border:\s*0;\s*border-radius:\s*0;\s*\}/)
  expect(contentCss).toMatch(/\.sw-table-frame th\s*\{[^}]*color-mix\(in srgb, var\(--sw-text\) 2%, var\(--sw-surface\)\);/s)
  expect(contentCss).toMatch(/\.sw-table-frame thead th\s*\{\s*border-bottom:\s*1px solid var\(--sw-border\);\s*\}/)
  expect(contentCss).toMatch(/\.sw-table-frame tbody tr\s*\{\s*border-top:\s*1px solid var\(--sw-hairline,\s*var\(--sw-border\)\);\s*\}/)
  expect(contentCss).toMatch(/\.sw-table-frame tbody tr:last-child\s*\{\s*border-bottom:\s*1px solid var\(--sw-hairline,\s*var\(--sw-border\)\);\s*\}/)
  expect(contentCss).toMatch(/\.sw-stat-grid\s*\{[^}]*gap:\s*0;[^}]*padding-bottom:\s*12px;[^}]*border-bottom:\s*1px solid var\(--sw-hairline,\s*var\(--sw-border\)\);/s)
  expect(contentCss).toMatch(/\.sw-stat-grid > \.sw-stat-card\s*\{[^}]*border:\s*0;\s*border-radius:\s*0;\s*box-shadow:\s*none;\s*background:\s*transparent;[^}]*padding:\s*8px 16px;/s)
  expect(primitivesCss).toMatch(/\.sw-stat-card:is\(\[data-active="true"\],\s*\[aria-pressed="true"\]\)\s*\{[^}]*box-shadow:\s*inset 0 2px 0 0 var\(--primary,\s*var\(--sw-accent\)\);/s)
  expect(primitivesCss).toMatch(/\.sw-stat-card\[data-interactive="true"\]\s+\[data-slot="card-header"\]\s*\{[^}]*padding-inline-end:\s*20px;/s)
  expect(primitivesCss).toMatch(/\.sw-stat-card:is\(\[data-active="true"\],\s*\[aria-pressed="true"\]\)::after\s*\{[^}]*content:\s*"✓";[^}]*top:\s*8px;[^}]*right:\s*12px;[^}]*bottom:\s*auto;/s)
  expect(primitivesCss).toMatch(/\.sw-trend-chart-tooltip\s*\{[^}]*box-shadow:\s*var\(--sw-shadow-md\);/s)
  expect(primitivesCss).toMatch(/\.sw-trend-chart-empty\s*\{[^}]*border:\s*0;/s)

  // 5. interaction.css: soft borderless alerts, L3 floating layers preserved
  expect(interactionCss).toMatch(/\[data-slot="alert"\]\s*\{[^}]*padding:\s*12px 14px;\s*border:\s*0;[^}]*background:\s*var\(--sw-hover\);/s)
  expect(interactionCss).toMatch(/\[data-slot="alert"\]\[data-variant="destructive"\]\s*\{[^}]*background:\s*color-mix\(in srgb, var\(--sw-danger\) 9%, transparent\);/s)
  expect(interactionCss).toMatch(/\[data-slot="popover-content"\]\s*\{[^}]*border:\s*1px solid var\(--sw-border\);[^}]*box-shadow:\s*var\(--sw-shadow-md,\s*var\(--sw-shadow-sm\)\);/s)
  expect(interactionCss).toMatch(/\.sw-modal\s*\{[^}]*border:\s*1px solid var\(--sw-border\);/s)

  // 6. composites.css & collection-view.css: frameless data-card with >=12px toolbar padding, 3-tier restrained status pills, flat cards/chips/facets
  const compositesCss = styles.find(style => style.file === 'composites.css')!.css
  const collectionCss = styles.find(style => style.file === 'collection-view.css')!.css
  expect(compositesCss).toMatch(/&\s*\.sw-data-card\s*\{[^}]*border:\s*0;\s*border-radius:\s*0;\s*background:\s*transparent;[^}]*box-shadow:\s*none;/s)
  expect(compositesCss).toMatch(/&\s*:is\(\.sw-data-card-header,\s*\.sw-data-card-toolbar\)\s*\{[^}]*padding:\s*var\(--sw-card-toolbar-pad-y,\s*12px\)\s+12px;[^}]*border-bottom:\s*1px solid var\(--sw-hairline,\s*var\(--sw-border\)\);/s)
  expect(compositesCss).toMatch(/&\s*\.sw-status-pill\s*\{[^}]*white-space:\s*nowrap;[^}]*border:\s*1px solid var\(--sw-pill-border\);/s)
  expect(compositesCss).toMatch(/&\s*\.sw-status-pill:is\(\[data-tone="ok"\],\s*\[data-tone="success"\],\s*\[data-tone="active"\],\s*\[data-tone="brand"\],\s*\[data-tone="info"\]\)::before\s*\{[^}]*width:\s*6px;[^}]*height:\s*6px;[^}]*border-radius:\s*9999px;/s)
  expect(compositesCss).toMatch(/&\s*\.sw-status-pill:is\(\[data-tone="warn"\],\s*\[data-tone="warning"\]\)\s*\{[^}]*--sw-pill-bg:\s*var\(--sw-status-warn-bg,[^;]+;[^}]*--sw-pill-border:\s*var\(--sw-status-warn-border,[^;]+;[^}]*--sw-pill-text:\s*var\(--sw-status-warn-text,[^;]+;/s)
  expect(compositesCss).toMatch(/&\s*\.sw-status-pill\[data-tone="danger"\]\s*\{[^}]*--sw-pill-bg:\s*var\(--sw-status-danger-bg,[^;]+;[^}]*--sw-pill-border:\s*var\(--sw-status-danger-border,[^;]+;[^}]*--sw-pill-text:\s*var\(--sw-status-danger-text,[^;]+;/s)
  expect(compositesCss).toMatch(/\.sw-visual-diff-mode-btn\[data-active="true"\]\s*\{[^}]*color:\s*var\(--sw-accent\);[^}]*box-shadow:\s*none;/s)
  expect(compositesCss).toMatch(/\.sw-fallback-card\s*\{[^}]*box-shadow:\s*none;/s)
  expect(collectionCss).toMatch(/\.sw-rc-card\s*\{[^}]*border:\s*1px solid var\(--sw-border\);[^}]*box-shadow:\s*none;/s)
  expect(collectionCss).toMatch(/\.sw-rc-card\[data-selected="true"\]\s*\{[^}]*border-color:\s*var\(--sw-accent\);[^}]*box-shadow:\s*inset 0 0 0 1px var\(--sw-accent\);/s)
  expect(collectionCss).toMatch(/\.sw-rc-view-strip button\[aria-pressed="true"\]\s*\{[^}]*box-shadow:\s*inset 0 -2px var\(--sw-accent\);\s*background:\s*transparent;/s)
  expect(collectionCss).toMatch(/\.sw-rc-tree-quick-filters\s*\{[^}]*padding-block:\s*2px;/s)
  expect(collectionCss).toMatch(/\.sw-rc-tree-qf-chip:focus-visible\s*\{[^}]*outline-offset:\s*-2px;/s)

  // 7. records.css: frameless detail/triage/quote/graph/related, underline activity tabs, compare double-border fix, shadow-free gantt/heatmap decorations, preserved L2/L3 boundaries
  const recordsCss = styles.find(style => style.file === 'records.css')!.css
  expect(recordsCss).toMatch(/\.sw-rc-related-list\s*\{[^}]*box-shadow:\s*none;[^}]*border:\s*0;[^}]*border-block:\s*1px solid var\(--sw-hairline,\s*var\(--sw-border\)\);/s)
  expect(recordsCss).toMatch(/\.sw-rc-related-action\s*\{[^}]*border:\s*0;[^}]*background:\s*var\(--sw-hover\);/s)
  expect(recordsCss).toMatch(/\.sw-rc-related-empty\s*\{[^}]*border:\s*0;[^}]*background:\s*var\(--sw-hover\);/s)
  expect(recordsCss).toMatch(/\.sw-rc-summary\s*\{[^}]*border:\s*0;[^}]*background:\s*color-mix\(in srgb,\s*var\(--sw-danger\)\s+8%,\s*transparent\);/s)
  expect(recordsCss).toMatch(/\.sw-rc-detail\s*\{[^}]*border:\s*0;\s*border-radius:\s*0;/s)
  expect(recordsCss).toMatch(/\.sw-rc-activity > \.sw-tabs > button\[aria-selected="true"\]\s*\{[^}]*background:\s*transparent;\s*box-shadow:\s*none;/s)
  expect(recordsCss).toMatch(/\.sw-rc-activity > \.sw-tabs > button\[aria-selected="true"\]::after\s*\{[^}]*height:\s*2px;[^}]*background:\s*var\(--primary,\s*var\(--sw-accent\)\);/s)
  expect(recordsCss).toMatch(/\.sw-rc-triage\s*\{[^}]*border:\s*0;\s*border-block:\s*1px solid var\(--sw-hairline,\s*var\(--sw-border\)\);\s*border-radius:\s*0;/s)
  expect(recordsCss).toMatch(/:is\(\.sw-rc-quote,\s*\.sw-rc-graph\)\s*\{[^}]*border:\s*0;\s*border-block:\s*1px solid var\(--sw-hairline,\s*var\(--sw-border\)\);\s*border-radius:\s*0;/s)
  expect(recordsCss).toMatch(/\.sw-rc-graph-node\s*\{[^}]*border:\s*1px solid [^;]+;[^}]*box-shadow:\s*none;/s)
  expect(recordsCss).toMatch(/\.sw-rc-action-items label\s*\{[^}]*background:\s*var\(--sw-hover\);\s*border:\s*0;/s)
  expect(recordsCss).toMatch(/\.sw-rc-compare tbody :is\(th,\s*td\)\s*\{\s*border-top:\s*1px solid var\(--sw-hairline,\s*var\(--sw-border\)\);\s*\}/)
  expect(recordsCss).toMatch(/\.sw-rc-compare tbody:first-of-type tr:first-child :is\(th,\s*td\)\s*\{\s*border-top:\s*0;\s*\}/)
  expect(recordsCss).toMatch(/\.sw-rc-gantt \[data-slot="gantt-bar"\]\s*\{[^}]*box-shadow:\s*none;/s)
  expect(recordsCss).toMatch(/\.sw-rc-gantt \[data-slot="gantt-milestone"\]\s*\{[^}]*box-shadow:\s*none;/s)
  expect(recordsCss).toMatch(/\.sw-rc-gantt-legend li\[data-tone="milestone"\]::before\s*\{[^}]*box-shadow:\s*none;/s)
  expect(recordsCss).toMatch(/\.sw-rc-gantt-legend li\[data-tone="danger"\]::before\s*\{[^}]*box-shadow:\s*none;/s)
  expect(recordsCss).toMatch(/\.sw-rc-gantt-fixed\s*\{[^}]*box-shadow:\s*4px 0 6px -4px var\(--sw-border\);/s)
  expect(recordsCss).toMatch(/\.sw-rc-heatmap-legend span\s*\{[^}]*box-shadow:\s*none;/s)
  expect(recordsCss).toMatch(/\.sw-rc-heatmap-value\[data-selected\]\s*\{[^}]*box-shadow:\s*inset 0 0 0 2px var\(--sw-accent\);/s)
  expect(recordsCss).toMatch(/\.sw-rc-drop\s*\{[^}]*border:\s*1px dashed /s)
  expect(recordsCss).toMatch(/\.sw-rc-composer\s*\{[^}]*border:\s*1px solid var\(--sw-border\);/s)
  expect(recordsCss).toMatch(/\.sw-rc-status-menu\s*\{[^}]*border:\s*1px solid var\(--sw-border\);[^}]*box-shadow:\s*var\(--sw-shadow-md\);/s)
  expect(recordsCss).toMatch(/\.sw-rc-copy > span:not\(:empty\)\s*\{[^}]*border:\s*1px solid var\(--sw-border\);[^}]*box-shadow:\s*var\(--sw-shadow-sm\);/s)
})

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map(i => {
    const v = parseInt(clean.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

function contrastRatio(a: string, b: string): number {
  const l1 = hexLuminance(a)
  const l2 = hexLuminance(b)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

it('defines 3-tier restrained status palette tokens in light and dark modes with >=4.5:1 text contrast and unified 480px drawer token', () => {
  const light = theme.match(/^:is\(\.sw-shell-root, \.sw-workbench-root, \.sw-bootstrap\)\s*\{([^{}]*)\}/m)?.[1] ?? ''
  const dark = theme.match(/^:is\(\.sw-shell-root, \.sw-workbench-root, \.sw-bootstrap\):is\(\[data-theme="dark"\], \.dark\)[^{}]*\{([^{}]*)\}/m)?.[1] ?? ''

  expect(light).toContain('--wb-drawer-width: 480px;')
  for (const decl of [
    '--sw-status-l1-bg: #f4f5f8;',
    '--sw-status-l1-border: #e3e6ee;',
    '--sw-status-l1-text: #3f4756;',
    '--sw-status-l2-bg: #ffffff;',
    '--sw-status-l2-border: #dfe3ec;',
    '--sw-status-l2-text: #2b313f;',
    '--sw-status-dot-ok: #357a5b;',
    '--sw-status-dot-info: #555196;',
    '--sw-status-warn-bg: #fbf7f1;',
    '--sw-status-warn-border: #eadcc9;',
    '--sw-status-warn-text: #82521b;',
    '--sw-status-danger-bg: #fcf4f5;',
    '--sw-status-danger-border: #eed5d8;',
    '--sw-status-danger-text: #982b33;',
  ]) {
    expect(light, decl).toContain(decl)
  }

  const readHex = (block: string, token: string) => {
    const match = block.match(new RegExp(`${token}:\\s*(#[0-9a-fA-F]{6})`))
    expect(match?.[1], token).toBeTruthy()
    return match![1]!
  }

  for (const [label, block] of [['light', light], ['dark', dark]] as const) {
    expect(contrastRatio(readHex(block, '--sw-status-l1-bg'), readHex(block, '--sw-status-l1-text')), `${label} L1`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(readHex(block, '--sw-status-l2-bg'), readHex(block, '--sw-status-l2-text')), `${label} L2`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(readHex(block, '--sw-status-warn-bg'), readHex(block, '--sw-status-warn-text')), `${label} L3 warn`).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(readHex(block, '--sw-status-danger-bg'), readHex(block, '--sw-status-danger-text')), `${label} L3 danger`).toBeGreaterThanOrEqual(4.5)
  }
})
