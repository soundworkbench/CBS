// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { WorkbenchSidebarNav } from '../src/navigation'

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
  expect(child.marginInlineStart).toBe('18px')
  expect(child.paddingInlineStart).toBe('8px')
  expect(child.borderInlineStart).toBe('1px solid var(--sw-border)')
  expect(getComputedStyle(container.querySelector('main ul')!).listStyle).not.toBe('none')
})

const items = [
  { key: 'planning', label: 'Planning', path: '/rd/planning', children: [
    { key: 'ptree', label: 'Products', path: '/rd/planning/ptree' },
  ] },
  { key: 'ipd', label: 'IPD', path: '/rd/ipd', children: [
    { key: 'projects', label: 'Projects', path: '/rd/ipd/projects' },
    { key: 'tasks', label: 'Tasks', path: '/rd/ipd/tasks' },
  ] },
]

it('opens the current group on the first commit at the RD root and on navigation', () => {
  const commits: (string | null)[] = []
  const view = (location: string) => (
    <React.Profiler id="nav" onRender={() => {
      commits.push(document.querySelector('a[aria-current="page"]')?.getAttribute('href') ?? null)
    }}>
      <WorkbenchSidebarNav items={items} location={location} label="Navigation" />
    </React.Profiler>
  )
  const { rerender } = render(view('/rd'))
  expect(new Set(commits)).toEqual(new Set(['/rd/ipd/projects']))
  fireEvent.click(screen.getByRole('button', { name: 'IPD' }))
  rerender(view('/rd'))
  expect(screen.getByRole('button', { name: 'IPD' }).getAttribute('aria-expanded')).toBe('false')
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

it('respects an explicit root link and a collapsed sidebar', () => {
  const menus = [{ key: 'root', label: 'Overview', path: '/rd' }, ...items]
  const { rerender } = render(<WorkbenchSidebarNav items={menus} location="/rd" label="Navigation" />)
  expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Overview')
  rerender(<WorkbenchSidebarNav items={menus} location="/rd/ipd/tasks" label="Navigation" collapsed />)
  expect(screen.queryByRole('button', { expanded: true })).toBeNull()
  rerender(<WorkbenchSidebarNav items={menus} location="/rd/ipd/tasks" label="Navigation" />)
  expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Tasks')
})
