// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CircleDot } from 'lucide-react'
import { afterEach, expect, it, vi } from 'vitest'
import { resolveWorkbenchNavIcon, WorkbenchSidebarNav } from '../src/navigation'

afterEach(cleanup)

it('resets only sidebar lists before plugin styles load and preserves child indentation', () => {
  const css = readFileSync(join(__dirname, '../src/navigation.css'), 'utf8')
  const list = <ul><li><ol className="sw-nav-children"><li>Item</li></ol></li></ul>
  const { container } = render(<>
    <style>{css}</style>
    <nav className="sw-sidebar-nav">{list}</nav>
    <div className="sw-inset-sidebar-slot"><nav>{list}</nav></div>
    <main>{list}</main>
  </>)
  for (const element of container.querySelectorAll('nav :is(ul, ol, li)')) {
    const style = getComputedStyle(element)
    expect(style.listStyle).toBe('none')
    expect(style.marginBlockStart || style.marginTop).toBe('0px')
    expect(style.paddingTop).toBe('0px')
  }
  const child = getComputedStyle(container.querySelector('.sw-sidebar-nav ol')!)
  expect(child.marginInlineStart).toBe('14px')
  expect(child.paddingInlineStart).toBe('10px')
  expect(child.borderInlineStart).toBe('1px solid var(--sidebar-border, var(--sw-border))')
  expect(getComputedStyle(container.querySelector('main ul')!).listStyle).not.toBe('none')
  // Guard against double rotation (Tailwind v4 rotate-90 + legacy CSS transform: rotate(90deg) = 180deg)
  expect(css).not.toMatch(/\.sw-nav-chevron[^}]*rotate\s*\(/s)
})

const items = [
  { key: 'planning', label: 'Planning', path: '/rd/planning', group: 'Strategy', children: [
    { key: 'ptree', label: 'Products', path: '/rd/planning/ptree' },
  ] },
  { key: 'ipd', label: 'IPD', path: '/rd/ipd', group: 'Delivery', children: [
    { key: 'projects', label: 'Projects', path: '/rd/ipd/projects' },
    { key: 'tasks', label: 'Tasks', path: '/rd/ipd/tasks' },
  ] },
]

it('opens the current group on the first commit at the RD root, ignores group headers, and toggles whole-row buttons', () => {
  const commits: (string | null)[] = []
  const view = (location: string) => (
    <React.Profiler id="nav" onRender={() => {
      commits.push(document.querySelector('a[aria-current="page"]')?.getAttribute('href') ?? null)
    }}>
      <WorkbenchSidebarNav items={items} location={location} label="Navigation" />
    </React.Profiler>
  )
  const { rerender } = render(view('/rd'))
  expect(document.querySelector('.sw-sidebar-nav h2')).toBeNull()
  expect(new Set(commits)).toEqual(new Set(['/rd/ipd/projects']))
  // Parent with children renders as a single CollapsibleTrigger button, not a split link + arrow.
  const ipdButton = screen.getByRole('button', { name: 'IPD' })
  expect(document.querySelector('a[href="/rd/ipd"]')).toBeNull()
  fireEvent.click(ipdButton)
  rerender(view('/rd'))
  expect(ipdButton.getAttribute('aria-expanded')).toBe('false')
  // Collapsed parent with an active child highlights the parent row.
  expect(ipdButton.getAttribute('data-active')).toBe('true')
  for (const [location, path] of [
    ['/rd/planning/ptree/?q=test#details', '/rd/planning/ptree'],
    ['/rd/', '/rd/ipd/projects'],
  ] as const) {
    commits.length = 0
    rerender(view(location))
    expect(new Set(commits)).toEqual(new Set([path]))
  }
  expect(screen.getAllByRole('button', { expanded: true })).toHaveLength(2)
})

it('renders leaf items as direct links without chevrons and expands sidebar when clicking a collapsed parent', () => {
  const onExpand = vi.fn()
  const menus = [{ key: 'overview', label: 'Overview', path: '/rd' }, ...items]
  const { rerender } = render(<WorkbenchSidebarNav items={menus} location="/rd" label="Navigation" onExpand={onExpand} />)
  const leaf = screen.getByRole('link', { current: 'page' })
  expect(leaf.textContent).toBe('Overview')
  expect(leaf.querySelector('.sw-nav-chevron')).toBeNull()
  rerender(<WorkbenchSidebarNav items={menus} location="/rd/ipd/tasks" label="Navigation" collapsed onExpand={onExpand} />)
  expect(screen.queryByRole('button', { expanded: true })).toBeNull()
  expect(screen.getByRole('button', { name: 'IPD' }).getAttribute('data-active')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Planning' }))
  expect(onExpand).toHaveBeenCalledOnce()
  rerender(<WorkbenchSidebarNav items={menus} location="/rd/ipd/tasks" label="Navigation" onExpand={onExpand} />)
  expect(screen.getByRole('button', { name: 'Planning' }).getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Tasks')
})

it('maps semantic icons for all domains without falling back to CircleDot placeholders', () => {
  const domainKeys = [
    ['overview', undefined], ['build', undefined],
    ['insights', 'chart'], ['planning', 'network'], ['ipd', 'tasks'], ['gtm', 'dashboard'], ['plm', 'database'],
    ['monitor', 'activity'], ['anomaly', undefined],
    ['overview', 'calendar'], ['targets', 'chart'], ['architecture', 'network'], ['catalog', 'folder'],
    ['tech', 'database'], ['markets', 'grid'], ['budget', 'list'],
    ['news', 'newspaper'], ['digests', 'book'], ['tenders', 'gavel'], ['products', 'package'], ['companies', 'building'],
    ['ontology', 'grid'], ['crosswalk', 'git-branch'],
  ] as const
  for (const [key, icon] of domainKeys) {
    expect(resolveWorkbenchNavIcon(icon, key), `${key}/${icon}`).not.toBe(CircleDot)
  }
  expect(resolveWorkbenchNavIcon(undefined, 'unknown-custom-key')).toBe(CircleDot)
})
