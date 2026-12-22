// @vitest-environment jsdom
import * as React from 'react'
import { optimize } from '@tailwindcss/node'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InlineStatusSelect } from '../src/inline-quick-edit'
import { Popover, PopoverContent, PopoverTrigger } from '../src/interaction'
import { Select } from '../src/patterns'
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
  // The real stylesheet decides here. jsdom runs no animations, but Radix only reads the computed
  // name and waits for the event. It keeps the style object, which is live in browsers and a
  // snapshot in jsdom.
  beforeEach(() => {
    const style = document.createElement('style')
    // The shipping build flattens nesting the same way.
    style.textContent = optimize(interaction).code
    document.head.append(style)
    const read = window.getComputedStyle.bind(window)
    Element.prototype.scrollIntoView ??= () => {}
    vi.stubGlobal('CSS', { escape: (name: string) => name })
    vi.spyOn(window, 'getComputedStyle').mockImplementation((node, pseudo) => new Proxy(read(node, pseudo), {
      get(computed, key) {
        if (key === 'animationName') return animationName(node)
        const value = Reflect.get(computed, key, computed)
        return typeof value === 'function' ? value.bind(computed) : value
      },
    }))
    function animationName(node: Element) {
      return read(node).getPropertyValue('animation').match(/sw-layer-(in|out)/)?.[0] ?? 'none'
    }
    return () => style.remove()
  })
  function finish(node: Element) {
    const event = new Event('animationend', { bubbles: true })
    Object.assign(event, { animationName: 'sw-layer-out' })
    act(() => { node.dispatchEvent(event) })
  }
  const shell = ({ children }: React.PropsWithChildren) => <div className="sw-shell-root">{children}</div>

  it('keeps a closing sheet mounted and unmounts it when the exit ends', async () => {
    const user = userEvent.setup()
    render(<Sheet><SheetTrigger>打开</SheetTrigger><SheetContent aria-describedby={undefined}><SheetTitle>详情</SheetTitle></SheetContent></Sheet>, { wrapper: shell })
    await user.click(screen.getByRole('button', { name: '打开' }))
    const sheet = screen.getByRole('dialog')
    await user.keyboard('{Escape}')
    expect(sheet.isConnected).toBe(true)
    expect(sheet.dataset.state).toBe('closed')
    finish(sheet)
    expect(sheet.isConnected).toBe(false)
  })

  it('reuses a popover that is reopened halfway through its exit', async () => {
    const user = userEvent.setup()
    render(<Popover><PopoverTrigger>筛选</PopoverTrigger><PopoverContent aria-label="筛选条件">内容</PopoverContent></Popover>, { wrapper: shell })
    const trigger = screen.getByRole('button', { name: '筛选' })
    await user.click(trigger)
    const popover = screen.getByRole('dialog')
    await user.click(trigger)
    expect(popover.dataset.state).toBe('closed')
    await user.click(trigger)
    expect(popover.isConnected).toBe(true)
    expect(popover.dataset.state).toBe('open')
  })

  // While either is still mounted, Radix swallows the next click: the one that reopens a menu, and
  // after a select every click on the page. Clicks in jsdom cannot show this, because React
  // renders between two listeners only for real events.
  it('unmounts menus and selects as soon as they close', async () => {
    const user = userEvent.setup()
    render(<>
      <DropdownMenu><DropdownMenuTrigger>切换工作台</DropdownMenuTrigger>
        <DropdownMenuContent><DropdownMenuItem>研发</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
      <InlineStatusSelect label="修改状态" value="a" onValueChange={() => {}}
        options={[{ value: 'a', label: '进行中' }, { value: 'b', label: '已完成' }]} />
      <Select label="类别" value="a" onValueChange={() => {}} options={[{ value: 'a', label: '甲类' }, { value: 'b', label: '乙类' }]} />
    </>, { wrapper: shell })
    for (const [trigger, role] of [
      [screen.getByRole('button', { name: '切换工作台' }), 'menu'],
      [screen.getByRole('button', { name: '修改状态' }), 'menu'],
      [screen.getByRole('combobox', { name: '类别' }), 'listbox'],
    ] as const) {
      act(() => trigger.focus())
      await user.keyboard('{Enter}')
      const layer = screen.getByRole(role)
      expect(window.getComputedStyle(layer).animationName).toBe('sw-layer-in')
      await user.keyboard('{Escape}')
      expect(layer.isConnected).toBe(false)
      expect(document.body.style.pointerEvents).not.toBe('none')
    }
  })
})
