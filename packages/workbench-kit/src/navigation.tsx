import * as React from 'react'
import {
  BarChart3, Calendar, Check, ChevronDown, CircleDot, ClipboardList, Database, FileText,
  Folder, House, LayoutDashboard, LayoutGrid, ListChecks, Network, ShieldCheck, Users,
} from 'lucide-react'

const icons = new Map([
  ['home', House], ['grid', LayoutGrid], ['dashboard', LayoutDashboard], ['folder', Folder],
  ['check', Check], ['chart', BarChart3], ['calendar', Calendar], ['list', ClipboardList],
  ['tasks', ListChecks], ['users', Users], ['database', Database], ['network', Network],
  ['file', FileText], ['audit', ShieldCheck],
])

export interface WorkbenchNavLink {
  key: string
  label: string
  path: string
  badge?: number
  alert?: 'red' | 'orange'
}
export interface WorkbenchNavItem extends WorkbenchNavLink {
  icon?: string
  group?: string
  children?: readonly WorkbenchNavLink[]
}

function Indicators({ item }: { item: WorkbenchNavLink }) {
  return <>
    {item.alert && <span className="sw-nav-dot" data-alert={item.alert} role="img" aria-label={item.alert} />}
    {!!item.badge && <span className="sw-badge">{item.badge}</span>}
  </>
}

export function WorkbenchSidebarNav({ items, location, label, collapsed = false, onExpand, onPrefetch }: {
  items: readonly WorkbenchNavItem[]
  location: string
  label: string
  collapsed?: boolean
  onExpand?: () => void
  onPrefetch?: (path: string) => void
}) {
  const links = items.flatMap(item => [item, ...item.children ?? []])
  const pathname = location.split(/[?#]/)[0]?.replace(/\/$/, '')
  const active = links.find(link => link.path === location)
    ?? links.find(link => link.path === location.split('#')[0])
    ?? links.find(link => link.path === pathname)
  const parent = items.find(item => item.children?.some(link => link === active))?.key
  const [expanded, setExpanded] = React.useState(() => new Set(parent ? [parent] : []))
  React.useEffect(() => {
    if (parent) setExpanded(previous => new Set(previous).add(parent))
  }, [parent, active?.key])
  function toggle(key: string) {
    if (collapsed) onExpand?.()
    setExpanded(previous => {
      const next = new Set(previous)
      if (!collapsed && next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  const groups = new Map<string, WorkbenchNavItem[]>()
  for (const item of items) {
    const name = item.group ?? ''
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name)!.push(item)
  }
  return <nav aria-label={label} className="sw-sidebar-nav" data-collapsed={collapsed}>
    {Array.from(groups, ([name, entries]) => <div className="sw-nav-group" key={name}>
      {name && <h2>{name}</h2>}
      {entries.map(item => {
        const Icon = icons.get(item.icon ?? '') ?? CircleDot
        const nested = !!item.children?.length
        const open = !collapsed && expanded.has(item.key)
        return <React.Fragment key={item.key}>
          <div className="sw-nav-row" data-active={active === item || (parent === item.key && !open)}>
            <a href={item.path} title={item.label} onMouseEnter={() => onPrefetch?.(item.path)}
              onFocus={() => onPrefetch?.(item.path)} aria-current={active === item ? 'page' : undefined}
              onClick={event => {
                if (collapsed && nested && onExpand && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
                  event.preventDefault()
                  toggle(item.key)
                }
              }}>
              <Icon size={16} strokeWidth={1.75} aria-hidden />
              <span className="sw-nav-label">{item.label}</span>
              <Indicators item={item} />
            </a>
            {nested && <button type="button" aria-label={item.label} aria-expanded={open} onClick={() => toggle(item.key)}>
              <ChevronDown size={16} strokeWidth={1.75} aria-hidden />
            </button>}
          </div>
          {open && nested && <div className="sw-nav-children">
            {item.children!.map(child => <a key={child.key} href={child.path} title={child.label}
              onMouseEnter={() => onPrefetch?.(child.path)} onFocus={() => onPrefetch?.(child.path)}
              aria-current={active === child ? 'page' : undefined}>
              <span className="sw-nav-label">{child.label}</span><Indicators item={child} />
            </a>)}
          </div>}
        </React.Fragment>
      })}
    </div>)}
  </nav>
}
