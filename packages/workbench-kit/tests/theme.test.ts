import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const src = join(__dirname, '../src')

it('leaves the host palette intact across shared styles and nested workbenches', () => {
  const hostToken = /--sw-(?:accent|accent-soft|muted-surface|surface|text|muted-text|border|success|warning|danger|backdrop|hover)\s*:/
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (file.endsWith('.css')) {
      expect(readFileSync(join(src, file), 'utf8'), file).not.toMatch(hostToken)
    }
  }
})

it('uses the unmodified host accent for primary actions and the sidebar team mark', () => {
  const theme = readFileSync(join(src, 'theme.css'), 'utf8')
  for (const token of ['primary', 'sidebar-primary']) {
    const declarations = theme.matchAll(new RegExp(`--${token}\\s*:\\s*([^;}]+)`, 'g'))
    const values = Array.from(declarations, match => match[1]!.trim())
    expect(values.length).toBeGreaterThan(0)
    expect(new Set(values)).toEqual(new Set(['var(--sw-accent)']))
  }
})
