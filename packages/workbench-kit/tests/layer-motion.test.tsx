// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../src/ui/dropdown-menu'
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '../src/ui/sheet'

const css = (name: string) => readFileSync(resolve(__dirname, '../src', name), 'utf8')
const interaction = css('interaction.css')
const controls = css('controls.css')
const composites = css('composites.css')
const blueprint = css('blueprint/blueprint.css')

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('layer motion contract', () => {
  it.each([['interaction.css', interaction, 'sw-layer'], ['blueprint.css', blueprint, 'sw-bp-drawer']])(
    'gives %s an entrance and an exit under different names, both defined in the same file', (_file, source, name) => {
      // Radix unmounts at once when the names match, and never when one has no keyframes.
      for (const phase of ['in', 'out']) {
        expect(source).toMatch(new RegExp(`animation: ${name}-${phase} `))
        expect(source).toContain(`@keyframes ${name}-${phase} `)
      }
      expect(source).toContain('@starting-style')
      expect(source).toContain('@media (prefers-reduced-motion: reduce)')
    })

  it('uses the agreed times, curves and origins', () => {
    const declared = (name: string) => Array.from(interaction.matchAll(new RegExp(`${name}: ([^;]+);`, 'g')), match => match[1])
    // Menu, sheet, reduced motion.
    expect(declared('--sw-layer-in')).toEqual(['140ms', '260ms', '100ms'])
    expect(declared('--sw-layer-out')).toEqual(['100ms', '200ms', '100ms'])
    expect(declared('--sw-layer-scale')).toEqual(['.97', 'none', 'none'])
    expect(declared('--sw-layer-shift').at(-1)).toBe('none')
    expect(declared('--sw-ease-drawer')).toEqual(['cubic-bezier(.32, .72, 0, 1)'])
    for (const layer of ['popover', 'select', 'dropdown-menu']) {
      expect(interaction).toContain(`transform-origin: var(--radix-${layer}-content-transform-origin)`)
    }
  })

  it('shares one press scale, slides the switch and lets the batch bar leave', () => {
    expect(controls).toContain('--sw-press-scale: .97;')
    for (const source of [controls, composites, blueprint]) {
      expect(source).not.toMatch(/:active[^{]*\{ transform: scale\([\d.]/)
    }
    expect(controls).toContain('translateX(var(--sw-switch-travel, 16px))')
    expect(composites).toContain('animation: sw-batch-out 120ms ease-out forwards;')
    expect(composites).toContain('animation-name: sw-batch-fade;')
  })
})

describe('layers during their exit', () => {
  // jsdom runs no animations, but Radix only reads the computed name and waits for the event. It
  // keeps the style object, which is live in browsers and a snapshot in jsdom.
  function animate() {
    vi.stubGlobal('CSS', { escape: (name: string) => name })
    const read = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((node, pseudo) => new Proxy(read(node, pseudo), {
      get(style, key) {
        const state = (node as HTMLElement).dataset.state
        if (key === 'animationName') return state === 'open' ? 'sw-layer-in' : state === 'closed' ? 'sw-layer-out' : 'none'
        const value = Reflect.get(style, key, style)
        return typeof value === 'function' ? value.bind(style) : value
      },
    }))
  }
  function finish(node: Element) {
    const event = new Event('animationend', { bubbles: true })
    Object.assign(event, { animationName: 'sw-layer-out' })
    act(() => { node.dispatchEvent(event) })
  }

  it('keeps a closing sheet mounted and unmounts it when the exit ends', async () => {
    animate()
    const user = userEvent.setup()
    render(<Sheet><SheetTrigger>打开</SheetTrigger><SheetContent aria-describedby={undefined}><SheetTitle>详情</SheetTitle></SheetContent></Sheet>)
    await user.click(screen.getByRole('button', { name: '打开' }))
    const sheet = screen.getByRole('dialog')
    await user.keyboard('{Escape}')
    expect(sheet.isConnected).toBe(true)
    expect(sheet.dataset.state).toBe('closed')
    finish(sheet)
    expect(sheet.isConnected).toBe(false)
  })

  it('keeps a closing menu mounted and reuses it when it is reopened halfway', async () => {
    animate()
    const user = userEvent.setup()
    function Demo() {
      const [open, setOpen] = React.useState(false)
      return <>
        <button onClick={() => setOpen(value => !value)}>切换</button>
        <DropdownMenu open={open} modal={false}><DropdownMenuTrigger>菜单</DropdownMenuTrigger>
          <DropdownMenuContent><DropdownMenuItem>复制</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
      </>
    }
    render(<Demo />)
    const button = screen.getByRole('button', { name: '切换' })
    await user.click(button)
    const menu = screen.getByRole('menu')
    await user.click(button)
    expect(menu.dataset.state).toBe('closed')
    await user.click(button)
    expect(menu.isConnected).toBe(true)
    expect(menu.dataset.state).toBe('open')
    await user.click(button)
    finish(menu)
    expect(menu.isConnected).toBe(false)
  })
})
