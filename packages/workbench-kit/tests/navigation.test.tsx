// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CircleDot, Compass } from 'lucide-react'
import { afterEach, expect, it, vi } from 'vitest'
import { resolveWorkbenchNavIcon, WorkbenchSidebarNav } from '../src/navigation'
import { SIDEBAR_WIDTH, SIDEBAR_WIDTH_ICON, SidebarProvider } from '../src/ui/sidebar'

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

it('opens every group on mount even when no child is active', () => {
  render(<WorkbenchSidebarNav items={items} location="/rd/overview" label="Navigation" />)
  for (const { label } of items) {
    expect(screen.getByRole('button', { name: label }).getAttribute('aria-expanded')).toBe('true')
  }
})

it('keeps manual toggles when items are rebuilt and opens newly nested groups', () => {
  const reports = { key: 'reports', label: 'Reports', path: '/rd/reports', children: [] }
  const { rerender } = render(
    <WorkbenchSidebarNav items={[...items, reports]} location="/rd" label="Navigation" />,
  )
  expect(screen.getByRole('link', { name: 'Reports' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Planning' }))
  const rebuilt = items.map((item) => ({ ...item }))
  const nested = { ...reports, children: [{ key: 'weekly', label: 'Weekly', path: '/rd/reports/weekly' }] }
  rerender(<WorkbenchSidebarNav items={[...rebuilt, nested]} location="/rd" label="Navigation" />)
  expect(screen.getByRole('button', { name: 'Planning' }).getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByRole('button', { name: 'Reports' }).getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Planning' }))
  rerender(<WorkbenchSidebarNav items={[...rebuilt, nested]} location="/rd" label="Navigation" />)
  expect(screen.getAllByRole('button', { expanded: true })).toHaveLength(3)
})

it('opens all new groups when switching workbenches without remounting', () => {
  const { rerender } = render(<WorkbenchSidebarNav items={items} location="/rd" label="Navigation" />)
  fireEvent.click(screen.getByRole('button', { name: 'Planning' }))
  const other = ['Sales', 'Support'].map((key) => ({
    key, label: key, path: '/hub/' + key,
    children: [{ key: key + '-queue', label: 'Queue', path: '/hub/' + key + '/queue' }],
  }))
  rerender(<WorkbenchSidebarNav items={other} location="/hub/Sales/queue" label="Navigation" />)
  for (const { label } of other) {
    expect(screen.getByRole('button', { name: label }).getAttribute('aria-expanded')).toBe('true')
  }
  rerender(<WorkbenchSidebarNav items={items} location="/rd" label="Navigation" />)
  for (const { label } of items) {
    expect(screen.getByRole('button', { name: label }).getAttribute('aria-expanded')).toBe('true')
  }
})

it('reopens a manually closed group when navigating to a sibling child', () => {
  const { rerender } = render(<WorkbenchSidebarNav items={items} location="/rd/ipd/projects" label="Navigation" />)
  const ipd = screen.getByRole('button', { name: 'IPD' })
  fireEvent.click(ipd)
  expect(ipd.getAttribute('aria-expanded')).toBe('false')
  rerender(<WorkbenchSidebarNav items={items} location="/rd/ipd/tasks" label="Navigation" />)
  expect(ipd.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Tasks')
})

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

it('maps plan alias to the same Compass icon as planning', () => {
  const planningIcon = resolveWorkbenchNavIcon('planning')
  expect(planningIcon).toBe(Compass)
  expect(resolveWorkbenchNavIcon('plan')).toBe(planningIcon)
  expect(resolveWorkbenchNavIcon(undefined, 'plan')).toBe(planningIcon)
  expect(resolveWorkbenchNavIcon(' PLAN ')).toBe(planningIcon)
})

it('respects defaultCollapsed: true unless a child is active and auto-expands on route change', () => {
  const mixed = [
    {
      key: 'ipd', label: 'IPD', path: '/rd/ipd', defaultCollapsed: false,
      children: [{ key: 'projects', label: 'Projects', path: '/rd/ipd/projects' }],
    },
    {
      key: 'plm', label: 'PLM', path: '/rd/plm', defaultCollapsed: true,
      children: [{ key: 'bom', label: 'BOM', path: '/rd/plm/bom' }],
    },
    {
      key: 'gtm', label: 'GTM', path: '/rd/gtm', defaultCollapsed: true,
      children: [{ key: 'launch', label: 'Launch', path: '/rd/gtm/launch' }],
    },
  ]

  const { rerender } = render(<WorkbenchSidebarNav items={mixed} location="/rd/overview" label="Navigation" />)
  expect(screen.getByRole('button', { name: 'IPD' }).getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('button', { name: 'PLM' }).getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByRole('button', { name: 'GTM' }).getAttribute('aria-expanded')).toBe('false')

  // Navigating into a child of a defaultCollapsed group auto-expands that parent.
  rerender(<WorkbenchSidebarNav items={mixed} location="/rd/plm/bom" label="Navigation" />)
  expect(screen.getByRole('button', { name: 'PLM' }).getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('button', { name: 'GTM' }).getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('BOM')

  // Mounting directly on a child inside a defaultCollapsed group starts expanded on first render.
  cleanup()
  render(<WorkbenchSidebarNav items={mixed} location="/rd/gtm/launch" label="Navigation" />)
  expect(screen.getByRole('button', { name: 'IPD' }).getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('button', { name: 'PLM' }).getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByRole('button', { name: 'GTM' }).getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Launch')
})

it('prefers /rd/biz/overview at the bare /rd root when registered and falls back to /rd/ipd/projects', () => {
  const fourGroupMenus = [
    {
      key: 'biz', label: '经营', path: '/rd/biz',
      children: [{ key: 'overview', label: '总览', path: '/rd/biz/overview' }],
    },
    ...items,
  ]
  const { rerender } = render(<WorkbenchSidebarNav items={fourGroupMenus} location="/rd" label="Navigation" />)
  expect(screen.getByRole('link', { current: 'page' }).getAttribute('href')).toBe('/rd/biz/overview')

  rerender(<WorkbenchSidebarNav items={items} location="/rd" label="Navigation" />)
  expect(screen.getByRole('link', { current: 'page' }).getAttribute('href')).toBe('/rd/ipd/projects')
})

it('highlights the same landing item at the bare /plm root', () => {
  const plm = (item: (typeof items)[number]) => JSON.parse(JSON.stringify(item).replaceAll('/rd/', '/plm/')) as typeof item
  const menus = items.map(plm)
  const overview = {
    key: 'biz', label: '经营', path: '/plm/biz',
    children: [{ key: 'overview', label: '总览', path: '/plm/biz/overview' }],
  }
  const { rerender } = render(<WorkbenchSidebarNav items={[overview, ...menus]} location="/plm" label="Navigation" />)
  expect(screen.getByRole('link', { current: 'page' }).getAttribute('href')).toBe('/plm/biz/overview')

  rerender(<WorkbenchSidebarNav items={menus} location="/plm" label="Navigation" />)
  expect(screen.getByRole('link', { current: 'page' }).getAttribute('href')).toBe('/plm/ipd/projects')
})

it('uses compact 28px sidebar menu buttons, tight submenu spacing, top breathing room, and preserves focus rings', () => {
  const css = readFileSync(join(__dirname, '../src/navigation.css'), 'utf8')
  const { container } = render(<>
    <style>{css}</style>
    <WorkbenchSidebarNav items={items} location="/rd/ipd/projects" label="Navigation" />
  </>)

  const nav = container.querySelector('nav.sw-sidebar-nav')!
  expect(getComputedStyle(nav).paddingBlockStart).toBe('4px')

  const menu = container.querySelector('[data-slot="sidebar-menu"]')!
  expect(menu.className).toContain('gap-1')

  const parentBtn = screen.getByRole('button', { name: 'IPD' })
  expect(parentBtn.className).toContain('h-7')
  expect(parentBtn.className).toContain('px-2')
  expect(parentBtn.className).toContain('py-1')
  expect(parentBtn.className).toContain('focus-visible:ring-2')
  expect(parentBtn.className).not.toContain('h-8')

  const subMenu = container.querySelector('[data-slot="sidebar-menu-sub"]')!
  expect(subMenu.className).toContain('gap-0.5')
  expect(subMenu.className).toContain('mt-0.5')
  expect(subMenu.className).toContain('mb-1.5')
  expect(subMenu.className).not.toContain('gap-1')
  expect(getComputedStyle(subMenu).marginBlock).toBe('2px 6px')

  const subLink = screen.getByRole('link', { name: 'Projects' })
  expect(subLink.className).toContain('h-7')
  expect(subLink.className).toContain('px-2')
  expect(subLink.className).toContain('py-1')
  expect(subLink.className).toContain('focus-visible:ring-2')
  expect(subLink.className).not.toContain('h-8')
})

it('narrows desktop sidebar width to 176px and icon rail to 52px', () => {
  expect(SIDEBAR_WIDTH).toBe('176px')
  expect(SIDEBAR_WIDTH_ICON).toBe('52px')
  const { container } = render(
    <SidebarProvider>
      <div>content</div>
    </SidebarProvider>,
  )
  const wrapper = container.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!
  expect(wrapper.style.getPropertyValue('--sidebar-width')).toBe('var(--sw-sidebar-width, 176px)')
  expect(wrapper.style.getPropertyValue('--sidebar-width-icon')).toBe('var(--sw-sidebar-width-icon, 52px)')
})

it('renders 14px chevrons that hide when expanded and reveal on row hover/focus', () => {
  const css = readFileSync(join(__dirname, '../src/navigation.css'), 'utf8')
  render(<WorkbenchSidebarNav items={items} location="/rd/ipd/projects" label="Navigation" />)

  const ipdButton = screen.getByRole('button', { name: 'IPD' })
  expect(ipdButton.getAttribute('data-state')).toBe('open')
  const chevron = ipdButton.querySelector('svg.sw-nav-chevron')!
  expect(chevron.getAttribute('width')).toBe('14')
  expect(chevron.getAttribute('height')).toBe('14')
  expect(chevron.getAttribute('class')).toContain('group-data-[state=open]/collapsible:rotate-90')

  fireEvent.click(ipdButton)
  expect(ipdButton.getAttribute('data-state')).toBe('closed')

  expect(css).toMatch(/\.sw-sidebar-nav \.sw-nav-chevron\s*\{[^}]*transition:\s*opacity 150ms ease,\s*transform 200ms ease/s)
  expect(css).toMatch(/@media\s*\(hover:\s*hover\)\s*\{[\s\S]*?\.sw-sidebar-nav \.sw-nav-row\[data-state="open"\] \.sw-nav-chevron\s*\{[^}]*opacity:\s*0;/s)
  expect(css).toMatch(/@media\s*\(hover:\s*hover\)\s*\{[\s\S]*?\.sw-sidebar-nav \.sw-nav-row\[data-state="open"\]:is\(:hover,\s*:focus-visible\) \.sw-nav-chevron\s*\{[^}]*opacity:\s*0\.85;/s)
  expect(css).toMatch(/@media\s*\(hover:\s*hover\)\s*\{[\s\S]*?\.sw-sidebar-nav \.sw-nav-row\[data-state="closed"\] \.sw-nav-chevron\s*\{[^}]*opacity:\s*0\.45;/s)
  expect(css).toMatch(/@media\s*\(hover:\s*hover\)\s*\{[\s\S]*?\.sw-sidebar-nav \.sw-nav-row\[data-state="closed"\]:is\(:hover,\s*:focus-visible\) \.sw-nav-chevron\s*\{[^}]*opacity:\s*0\.9;/s)
  expect(css).toMatch(/@media\s*\(hover:\s*none\)\s*\{[\s\S]*?\.sw-sidebar-nav \.sw-nav-chevron\s*\{[^}]*opacity:\s*0\.45;/s)
  expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.sw-sidebar-nav \.sw-nav-chevron\s*\{[^}]*transition:\s*none;/s)
})
