// @vitest-environment jsdom
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as mainIndex from '../src/index'
import { AnimatedNumber } from '../src/motion'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mockMatchMedia(initialMatches: boolean) {
  let matches = initialMatches
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const mql = {
    get matches() {
      return matches
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: vi.fn((_type: string, cb: (event: MediaQueryListEvent) => void) => {
      listeners.add(cb)
    }),
    removeEventListener: vi.fn((_type: string, cb: (event: MediaQueryListEvent) => void) => {
      listeners.delete(cb)
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => mql),
  )
  return {
    setMatches(next: boolean) {
      matches = next
      for (const cb of listeners) {
        cb({ matches: next, media: mql.media } as MediaQueryListEvent)
      }
    },
  }
}

describe('AnimatedNumber (./motion)', () => {
  it('stays isolated from the main barrel entry to avoid increasing initial JS bundle', () => {
    expect('AnimatedNumber' in mainIndex).toBe(false)
  })

  it('enables tabular-nums by default and formats thousands, CNY/RMB, percent, and prefix/suffix', () => {
    const { rerender } = render(<AnimatedNumber value={1234567.89} data-testid="num" />)
    const el = screen.getByTestId('num')
    expect(el.textContent).toBe('1,234,567.89')
    expect(el.className).toContain('tabular-nums')
    expect(el.style.fontVariantNumeric).toBe('tabular-nums')
    expect(el.getAttribute('data-mode')).toBe('static')

    rerender(<AnimatedNumber value={9876.5} preset="cny" data-testid="num" />)
    expect(screen.getByTestId('num').textContent).toBe('¥9,876.50')

    rerender(<AnimatedNumber value={9876.5} preset="rmb" data-testid="num" />)
    expect(screen.getByTestId('num').textContent).toBe('¥9,876.50')

    rerender(<AnimatedNumber value={0.256} preset="percent" data-testid="num" />)
    expect(screen.getByTestId('num').textContent).toBe('25.6%')

    rerender(
      <AnimatedNumber
        value={4200}
        preset="integer"
        prefix="共 "
        suffix=" 件"
        data-testid="num"
      />,
    )
    expect(screen.getByTestId('num').textContent).toBe('共 4,200 件')
  })

  it('respects prefers-reduced-motion and reacts to preference changes', () => {
    const media = mockMatchMedia(true)
    const { rerender } = render(<AnimatedNumber value={1280} data-testid="motion-num" />)

    const node = screen.getByTestId('motion-num')
    expect(node.getAttribute('data-reduced-motion')).toBe('true')
    expect(node.getAttribute('data-mode')).toBe('static')
    expect(node.textContent).toBe('1,280')

    act(() => {
      media.setMatches(false)
    })
    expect(screen.getByTestId('motion-num').getAttribute('data-reduced-motion')).toBe('false')

    act(() => {
      media.setMatches(true)
    })
    expect(screen.getByTestId('motion-num').getAttribute('data-reduced-motion')).toBe('true')

    rerender(
      <AnimatedNumber value={1280} respectMotionPreference={false} data-testid="motion-num" />,
    )
    expect(screen.getByTestId('motion-num').getAttribute('data-reduced-motion')).toBe('false')
  })

  it('renders fallback text for non-finite values and degrades safely in SSR', () => {
    render(<AnimatedNumber value={Number.NaN} data-testid="nan-num" />)
    expect(screen.getByTestId('nan-num').textContent).toBe('—')
    expect(screen.getByTestId('nan-num').getAttribute('data-mode')).toBe('fallback')

    const ssrHtml = renderToStaticMarkup(
      <AnimatedNumber value={3450} preset="cny" suffix=" 元" />,
    )
    expect(ssrHtml).toContain('¥3,450.00 元')
    expect(ssrHtml).toContain('tabular-nums')
    expect(ssrHtml).toContain('data-slot="animated-number"')
  })
})
