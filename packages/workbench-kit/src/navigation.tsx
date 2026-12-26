import * as React from 'react'
import {
  Activity, AlertTriangle, BarChart3, Blocks, BookOpen, Box, Boxes, Briefcase, Building2,
  Calculator, Calendar, Check, ChevronRight, CircleDot, ClipboardCheck, ClipboardList, Clock,
  Compass, Cpu, Database, FileSpreadsheet, FileText, FlaskConical, Folder, FolderKanban,
  FolderTree, Gauge, Gavel, GitBranch, Globe, House, Inbox, Layers, LayoutDashboard, LayoutGrid,
  ListChecks, Megaphone, Milestone, Network, Newspaper, Package, PackageCheck, Radar, Rocket,
  Settings, Shield, ShieldAlert, ShieldCheck, Sparkles, Swords, Target, TrendingUp, Users, Wrench,
  type LucideIcon,
} from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import {
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubButton,
  SidebarMenuSubItem,
} from './ui/sidebar'

const iconMap = new Map<string, LucideIcon>([
  // Core navigation keys
  ['home', House],
  ['overview', LayoutDashboard],
  ['dashboard', LayoutDashboard],
  ['grid', LayoutGrid],
  ['build', Layers],
  ['layers', Layers],
  ['blocks', Blocks],
  ['folder', Folder],
  ['kanban', FolderKanban],
  ['folder-kanban', FolderKanban],
  ['tree', FolderTree],
  ['folder-tree', FolderTree],
  ['catalog', FolderTree],
  ['check', Check],
  ['clipboard-check', ClipboardCheck],
  ['list', ClipboardList],
  ['tasks', ListChecks],
  ['chart', BarChart3],
  ['bar-chart', BarChart3],
  ['trending', TrendingUp],
  ['trending-up', TrendingUp],
  ['activity', Activity],
  ['monitor', Activity],
  ['anomaly', Activity],
  ['alert', AlertTriangle],
  ['alerts', ShieldAlert],
  ['shield-alert', ShieldAlert],
  ['calendar', Calendar],
  ['clock', Clock],
  ['timesheet', Clock],
  ['users', Users],
  ['company', Building2],
  ['companies', Building2],
  ['building', Building2],
  ['database', Database],
  ['network', Network],
  ['ontology', Network],
  ['crosswalk', GitBranch],
  ['git-branch', GitBranch],
  ['file', FileText],
  ['spreadsheet', FileSpreadsheet],
  ['book', BookOpen],
  ['digests', BookOpen],
  ['news', Newspaper],
  ['newspaper', Newspaper],
  ['tenders', Gavel],
  ['gavel', Gavel],
  ['audit', ShieldCheck],
  ['shield', Shield],
  ['shield-check', ShieldCheck],
  ['quality', ShieldCheck],
  ['radar', Radar],
  ['insights', Radar],
  ['compass', Compass],
  ['plan', Compass],
  ['planning', Compass],
  ['target', Target],
  ['targets', Target],
  ['milestone', Milestone],
  ['ipd', FolderKanban],
  ['gtm', Rocket],
  ['rocket', Rocket],
  ['megaphone', Megaphone],
  ['plm', Cpu],
  ['cpu', Cpu],
  ['tech', Cpu],
  ['lab', FlaskConical],
  ['flask', FlaskConical],
  ['products', Package],
  ['package', Package],
  ['package-check', PackageCheck],
  ['box', Box],
  ['boxes', Boxes],
  ['markets', Globe],
  ['globe', Globe],
  ['budget', Calculator],
  ['calculator', Calculator],
  ['gauge', Gauge],
  ['briefcase', Briefcase],
  ['architecture', Layers],
  ['inbox', Inbox],
  ['settings', Settings],
  ['wrench', Wrench],
  ['sparkles', Sparkles],
  ['swords', Swords],
])

export function resolveWorkbenchNavIcon(icon?: string, key?: string): LucideIcon {
  const byIcon = icon ? iconMap.get(icon.trim().toLowerCase()) : undefined
  if (byIcon) return byIcon
  const byKey = key ? iconMap.get(key.trim().toLowerCase()) : undefined
  if (byKey) return byKey
  return CircleDot
}

export interface WorkbenchNavLink {
  key: string
  label: string
  path: string
  badge?: number
  alert?: 'red' | 'orange'
}

export interface WorkbenchNavItem extends WorkbenchNavLink {
  icon?: string
  /** Accepted for backward compatibility with domain registrations; ignored in rendering. */
  group?: string
  /** When true, starts collapsed unless a child matches the active route. */
  defaultCollapsed?: boolean
  children?: readonly WorkbenchNavLink[]
}

function Indicators({ item }: { item: WorkbenchNavLink }) {
  return (
    <>
      {item.alert && (
        <span className="sw-nav-dot" data-alert={item.alert} role="img" aria-label={item.alert} />
      )}
      {!!item.badge && <span className="sw-badge">{item.badge}</span>}
    </>
  )
}

export function WorkbenchSidebarNav({
  items,
  location,
  label,
  collapsed = false,
  onExpand,
  onPrefetch,
}: {
  items: readonly WorkbenchNavItem[]
  location: string
  label: string
  collapsed?: boolean
  onExpand?: () => void
  onPrefetch?: (path: string) => void
}) {
  const links = items.flatMap((item) => [item, ...(item.children ?? [])])
  const pathname = location.split(/[?#]/)[0]?.replace(/\/$/, '')
  const active =
    links.find((link) => link.path === location) ??
    links.find((link) => link.path === location.split('#')[0]) ??
    links.find((link) => link.path === pathname) ??
    // The Product Workbench root lands on Overview when registered, falling back to Projects.
    ((pathname === '/plm' || pathname === '/rd') && !location.includes('#')
      ? links.find((link) => link.path === pathname + '/biz/overview') ??
        links.find((link) => link.path === pathname + '/ipd/projects')
      : undefined)
  const parent = items.find((item) => item.children?.some((link) => link === active))?.key
  const activeKey = active?.key

  const groups = items.filter((item) => item.children?.length)
  const groupKeys = groups.map((item) => item.key)
  const shouldExpandByDefault = (item: WorkbenchNavItem) =>
    !item.defaultCollapsed || item.key === parent

  const [knownGroups, setKnownGroups] = React.useState(() => new Set(groupKeys))
  const [expanded, setExpanded] = React.useState(
    () => new Set(groups.filter(shouldExpandByDefault).map((item) => item.key)),
  )
  const [route, setRoute] = React.useState({ parent, activeKey })

  // A manually closed group stays known while present, even when the host rebuilds items;
  // groups newly appearing (e.g. switching workbenches or gaining children) respect defaultCollapsed
  // unless they contain the active route.
  const groupKeySet = new Set(groupKeys)
  const addedGroups = groups.filter((item) => !knownGroups.has(item.key))
  const removed = [...knownGroups].some((key) => !groupKeySet.has(key))
  if (addedGroups.length || removed) {
    setKnownGroups(groupKeySet)
    setExpanded((previous) => {
      const next = new Set<string>()
      for (const key of previous) {
        if (groupKeySet.has(key)) next.add(key)
      }
      for (const item of addedGroups) {
        if (shouldExpandByDefault(item)) next.add(item.key)
      }
      return next
    })
  }

  // Synchronously reconcile during render so the active parent opens on the first
  // paint without flashing, while keeping manual toggles on the same route intact.
  if (route.parent !== parent || route.activeKey !== activeKey) {
    setRoute({ parent, activeKey })
    if (parent && !expanded.has(parent)) {
      setExpanded((previous) => new Set(previous).add(parent))
    }
  }

  function setOpen(key: string, open: boolean) {
    if (collapsed) {
      onExpand?.()
      setExpanded((previous) => new Set(previous).add(key))
      return
    }
    setExpanded((previous) => {
      const next = new Set(previous)
      if (open) next.add(key)
      else next.delete(key)
      return next
    })
  }

  return (
    <nav
      aria-label={label}
      className="sw-sidebar-nav flex min-h-0 flex-1 flex-col overflow-y-auto py-2 text-sidebar-foreground"
      data-collapsed={collapsed}
    >
      <SidebarMenu>
        {items.map((item) => {
          const Icon = resolveWorkbenchNavIcon(item.icon, item.key)
          const nested = !!item.children?.length
          const open = !collapsed && expanded.has(item.key)

          if (nested) {
            const parentActive = active === item || (parent === item.key && !open)
            return (
              <Collapsible
                key={item.key}
                asChild
                open={open}
                onOpenChange={(next) => setOpen(item.key, next)}
                className="group/collapsible"
              >
                <SidebarMenuItem>
                  <CollapsibleTrigger asChild>
                    <SidebarMenuButton
                      isActive={parentActive}
                      title={item.label}
                      className="sw-nav-row"
                      onMouseEnter={() => onPrefetch?.(item.path)}
                      onFocus={() => onPrefetch?.(item.path)}
                    >
                      <Icon size={16} strokeWidth={1.75} className="shrink-0" aria-hidden />
                      <span className="sw-nav-label flex-1 truncate">{item.label}</span>
                      <Indicators item={item} />
                      <ChevronRight
                        size={14}
                        strokeWidth={1.75}
                        className="sw-nav-chevron ml-auto shrink-0 transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90"
                        aria-hidden
                      />
                    </SidebarMenuButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <SidebarMenuSub>
                      {item.children!.map((child) => (
                        <SidebarMenuSubItem key={child.key}>
                          <SidebarMenuSubButton asChild isActive={active === child}>
                            <a
                              href={child.path}
                              title={child.label}
                              onMouseEnter={() => onPrefetch?.(child.path)}
                              onFocus={() => onPrefetch?.(child.path)}
                              aria-current={active === child ? 'page' : undefined}
                            >
                              <span className="sw-nav-label flex-1 truncate">{child.label}</span>
                              <Indicators item={child} />
                            </a>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>
            )
          }

          return (
            <SidebarMenuItem key={item.key}>
              <SidebarMenuButton asChild isActive={active === item} className="sw-nav-row">
                <a
                  href={item.path}
                  title={item.label}
                  onMouseEnter={() => onPrefetch?.(item.path)}
                  onFocus={() => onPrefetch?.(item.path)}
                  aria-current={active === item ? 'page' : undefined}
                >
                  <Icon size={16} strokeWidth={1.75} className="shrink-0" aria-hidden />
                  <span className="sw-nav-label flex-1 truncate">{item.label}</span>
                  <Indicators item={item} />
                </a>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )
        })}
      </SidebarMenu>
    </nav>
  )
}
