import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { ChevronDown, ChevronRight, ChevronUp, Search, X } from 'lucide-react'
import { Select } from '../controls'
import { Dialog, DialogOverlay } from '../ui/dialog'
import { BlueprintImage } from './BlueprintImage'
import { BlueprintTabs } from './BlueprintTabs'
import {
  BLUEPRINT_CONTRACT_SECTIONS,
  BLUEPRINT_GEN3_BENCHMARK_TARGET,
  evaluateLeafGateStatus,
  filterBlueprintTree,
  flattenBlueprintTree,
  formatBenchmarkBadge,
  formatBenchmarkSourceLabel,
  formatEvidenceTierLabel,
  formatLevelBadge,
  formatVerificationStatusLabel,
  isSafeBlueprintImageUrl,
  isSafeExternalHttpsUrl,
  summarizeBlueprintMetrics,
} from './gate'
import type {
  BlueprintBenchmarkEra,
  BlueprintBenchmarkEvidence,
  BlueprintEntryCoverage,
  BlueprintFeatureNode,
  BlueprintGateEvaluationOptions,
  BlueprintLightboxItem,
  BlueprintPersonaCheck,
  BlueprintVerificationStatus,
  BlueprintWorkbenchSpec,
  FlattenedBlueprintNode,
} from './types'

export type BlueprintDrawerTabId = 'contract' | 'benchmarks' | 'siblings'

export interface FeatureMapTabProps {
  spec: BlueprintWorkbenchSpec
  gateOptions?: BlueprintGateEvaluationOptions
  searchQuery: string
  onSearchQueryChange: (next: string) => void
  statusFilter: BlueprintVerificationStatus | 'all'
  onStatusFilterChange: (next: BlueprintVerificationStatus | 'all') => void
  collapsedIds: ReadonlySet<string>
  onCollapsedIdsChange: (next: ReadonlySet<string>) => void
  selectedNodeId: string | null
  onSelectNode: (nodeId: string | null) => void
  drawerTab: BlueprintDrawerTabId
  onDrawerTabChange: (tab: BlueprintDrawerTabId) => void
  onOpenLightbox: (item: BlueprintLightboxItem) => void
}

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: BlueprintVerificationStatus | 'all'
  label: string
}> = [
  { value: 'all', label: '全部状态' },
  ...([
    'invariant_proven', 'closed', 'unit_only', 'stale', 'needs_evidence', 'in_progress', 'planned', 'blocked',
  ] as const).map(value => ({ value, label: formatVerificationStatusLabel(value) })),
]

const ENTRY_COVERAGE_FIELDS: ReadonlyArray<{
  key: keyof BlueprintEntryCoverage
  label: string
}> = [
  { key: 'page', label: '页面' },
  { key: 'drawer', label: '抽屉' },
  { key: 'detail', label: '详情' },
  { key: 'mcp', label: 'AI 助手' },
  { key: 'sync', label: '同步' },
]

const ERA_LABELS: Record<BlueprintBenchmarkEra, string> = {
  gen1: '传统套件',
  gen2: '协作平台',
  gen3: '云原生产品',
}

const DRAWER_TABS: ReadonlyArray<{ id: BlueprintDrawerTabId; label: string }> = [
  { id: 'contract', label: '验收说明' },
  { id: 'benchmarks', label: '参考标杆' },
  { id: 'siblings', label: '同模块功能' },
]

function statusTone(status: BlueprintVerificationStatus): string {
  switch (status) {
    case 'invariant_proven':
    case 'closed':
      return 'closed'
    case 'unit_only':
      return 'unit'
    case 'stale':
      return 'stale'
    case 'needs_evidence':
      return 'warning'
    case 'in_progress':
      return 'progress'
    case 'blocked':
      return 'blocked'
    case 'planned':
    default:
      return 'planned'
  }
}

/** 容器节点的聚合分布口径：已验证并入已完成，其余与叶子徽章一致。 */
const CONTAINER_SEGMENTS: ReadonlyArray<{
  label: string
  statuses: readonly BlueprintVerificationStatus[]
  alwaysShow?: boolean
}> = ([
  { statuses: ['closed', 'invariant_proven'], alwaysShow: true },
  { statuses: ['unit_only'] },
  { statuses: ['stale'] },
  { statuses: ['needs_evidence'], alwaysShow: true },
  { statuses: ['in_progress'], alwaysShow: true },
  { statuses: ['planned'], alwaysShow: true },
  { statuses: ['blocked'] },
] as const).map(segment => ({ ...segment, label: formatVerificationStatusLabel(segment.statuses[0]) }))

/** Below this width the drawer covers the map, so it becomes a modal with a backdrop. Matches blueprint.css. */
const NARROW_QUERY = '(max-width: 960px)'

function useNarrowViewport(): boolean {
  const [narrow, setNarrow] = React.useState(
    () => typeof window !== 'undefined' && Boolean(window.matchMedia?.(NARROW_QUERY).matches),
  )
  React.useEffect(() => {
    const query = window.matchMedia?.(NARROW_QUERY)
    if (!query) return
    const update = () => setNarrow(query.matches)
    update()
    query.addEventListener?.('change', update)
    return () => query.removeEventListener?.('change', update)
  }, [])
  return narrow
}

function summarizeContainer(node: BlueprintFeatureNode, gateOptions?: BlueprintGateEvaluationOptions) {
  const statuses = flattenBlueprintTree([node])
    .filter(item => item.isLeaf)
    .map(item => evaluateLeafGateStatus(item.node, gateOptions).verificationStatus)
  const segments = CONTAINER_SEGMENTS.map(segment => ({
    ...segment,
    tone: statusTone(segment.statuses[0]!),
    count: statuses.filter(status => segment.statuses.includes(status)).length,
  }))
  const metrics = summarizeBlueprintMetrics([node], gateOptions)
  return {
    total: statuses.length,
    closed: segments[0]!.count,
    contractComplete: metrics.completeContractCount,
    benchmarkMet: metrics.benchmarkFullyMetCount,
    benchmarkCovered: metrics.benchmarkCoveredCount,
    segments,
  }
}

function formatPersonaLabel(row: BlueprintPersonaCheck): string {
  if (row.label && row.label.trim().length > 0) return row.label
  if (row.persona === 'admin') return '管理员'
  if (row.persona === 'member') return '常规成员'
  if (row.persona === 'anonymous_or_denied') return '未登录或无权限'
  return row.persona
}

function hasAnyEntryCoverage(coverage?: BlueprintEntryCoverage): boolean {
  if (!coverage) return false
  return ENTRY_COVERAGE_FIELDS.some(field => {
    const value = coverage[field.key]
    return typeof value === 'string' && value.trim().length > 0
  })
}

export function FeatureMapTab({
  spec,
  gateOptions,
  searchQuery,
  onSearchQueryChange,
  statusFilter,
  onStatusFilterChange,
  collapsedIds,
  onCollapsedIdsChange,
  selectedNodeId,
  onSelectNode,
  drawerTab,
  onDrawerTabChange,
  onOpenLightbox,
}: FeatureMapTabProps) {
  const fullFlat = React.useMemo(() => flattenBlueprintTree(spec.nodes), [spec.nodes])
  const fullById = React.useMemo(() => {
    const map = new Map<string, FlattenedBlueprintNode>()
    for (const item of fullFlat) map.set(item.node.id, item)
    return map
  }, [fullFlat])

  const filteredTree = React.useMemo(
    () => filterBlueprintTree(spec.nodes, searchQuery, statusFilter, gateOptions),
    [spec.nodes, searchQuery, statusFilter, gateOptions],
  )

  const isFiltering = searchQuery.trim().length > 0 || statusFilter !== 'all'
  const visibleRows = React.useMemo(
    () => flattenBlueprintTree(filteredTree)
      .filter(item => item.ancestorIds.every(ancestorId => !collapsedIds.has(ancestorId))),
    [filteredTree, collapsedIds],
  )

  const collapseBelow = (depth: number) =>
    onCollapsedIdsChange(new Set(fullFlat.filter(item => !item.isLeaf && item.depth >= depth).map(item => item.node.id)))

  const toggleCollapse = (nodeId: string) => {
    const next = new Set(collapsedIds)
    if (!next.delete(nodeId)) next.add(nodeId)
    onCollapsedIdsChange(next)
  }

  const openEntry = selectedNodeId ? (fullById.get(selectedNodeId) ?? null) : null
  const drawerOpen = openEntry !== null
  // Keep the last record in the drawer while it slides out.
  const [selectedEntry, setSelectedEntry] = React.useState(openEntry)
  if (openEntry && openEntry !== selectedEntry) setSelectedEntry(openEntry)
  const selectedGate = React.useMemo(
    () => (selectedEntry ? evaluateLeafGateStatus(selectedEntry.node, gateOptions) : null),
    [selectedEntry, gateOptions],
  )

  const siblingEntries = React.useMemo(() => {
    if (!selectedEntry) return []
    return selectedEntry.siblingIds
      .map(id => fullById.get(id))
      .filter((entry): entry is FlattenedBlueprintNode => Boolean(entry))
  }, [selectedEntry, fullById])

  const childEntries = React.useMemo(() => {
    if (!selectedEntry || selectedEntry.isLeaf) return []
    return (selectedEntry.node.children ?? [])
      .map(child => fullById.get(child.id))
      .filter((entry): entry is FlattenedBlueprintNode => Boolean(entry))
  }, [selectedEntry, fullById])

  const narrow = useNarrowViewport()
  const drawerId = React.useId()
  const drawerRef = React.useRef<HTMLDivElement | null>(null)
  const drawerBodyRef = React.useRef<HTMLDivElement | null>(null)
  const searchRef = React.useRef<HTMLInputElement | null>(null)
  const rowRefs = React.useRef(new Map<string, HTMLDivElement>())
  const [activeRowId, setActiveRowId] = React.useState<string | null>(null)

  const visibleIds = React.useMemo(() => visibleRows.map(entry => entry.node.id), [visibleRows])

  // 从容器清单进入被收起的子项时，高亮与焦点落在最近的可见祖先行，不为此展开树表。
  const anchorRowId = React.useMemo(() => {
    if (!openEntry) return null
    const visible = new Set(visibleIds)
    return [openEntry.node.id, ...[...openEntry.ancestorIds].reverse()].find(id => visible.has(id)) ?? null
  }, [openEntry, visibleIds])

  React.useEffect(() => {
    if (anchorRowId) setActiveRowId(anchorRowId)
  }, [anchorRowId])

  // The table is one Tab stop: the row used last, or the first one when that row is hidden.
  const tabStopId = activeRowId && visibleIds.includes(activeRowId) ? activeRowId : visibleIds[0]

  // 上下切换优先沿树表可见顺序；当前节点不在可见行中时退回同级顺序。
  const stepIds = openEntry
    ? visibleIds.includes(openEntry.node.id) ? visibleIds : openEntry.siblingIds
    : []
  const stepIndex = openEntry ? stepIds.indexOf(openEntry.node.id) : -1
  const previousId = stepIndex > 0 ? stepIds[stepIndex - 1] : undefined
  const nextId = stepIndex >= 0 ? stepIds[stepIndex + 1] : undefined

  const switchTo = (nodeId: string | undefined, tab: BlueprintDrawerTabId = drawerTab) => {
    if (!nodeId) return
    onSelectNode(nodeId)
    onDrawerTabChange(tab)
    rowRefs.current.get(nodeId)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }

  const closeDrawer = () => onSelectNode(null)

  const clearFilters = () => {
    onSearchQueryChange('')
    onStatusFilterChange('all')
    searchRef.current?.focus()
  }

  const handleRowKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (event.target !== event.currentTarget || event.defaultPrevented) return
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    const { node, isLeaf, parentId } = visibleRows[index]!
    const expanded = !isLeaf && !collapsedIds.has(node.id)
    const moveTo = (target: number) => {
      const id = visibleIds[target]
      if (!id) return
      rowRefs.current.get(id)?.focus()
      // The side panel follows the row in focus, so records can be read without leaving the table.
      if (drawerOpen && !narrow) onSelectNode(id)
    }
    switch (event.key) {
      case 'ArrowDown': moveTo(index + 1); break
      case 'ArrowUp': moveTo(index - 1); break
      case 'Home': moveTo(0); break
      case 'End': moveTo(visibleIds.length - 1); break
      case 'ArrowRight':
        if (expanded) moveTo(index + 1)
        else if (!isLeaf) toggleCollapse(node.id)
        break
      case 'ArrowLeft':
        if (expanded) toggleCollapse(node.id)
        else if (parentId) moveTo(visibleIds.indexOf(parentId))
        break
      case 'Enter':
      case ' ':
        if (openEntry?.node.id === node.id) drawerRef.current?.focus({ preventScroll: true })
        else onSelectNode(node.id)
        break
      default: return
    }
    event.preventDefault()
  }

  const handleDrawerKeyDown = (event: React.KeyboardEvent) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    switchTo(event.key === 'ArrowUp' ? previousId : nextId)
  }

  React.useEffect(() => {
    if (drawerBodyRef.current) {
      drawerBodyRef.current.scrollTop = 0
    }
  }, [selectedNodeId, drawerTab])

  // 打开时焦点进入抽屉，关闭时回到原行。宽屏下用户在表格或搜索框中操作时不抢焦点。
  const wasOpen = React.useRef(false)
  const openedAt = React.useRef(0)
  React.useEffect(() => {
    const opened = drawerOpen && !wasOpen.current
    const closed = !drawerOpen && wasOpen.current
    wasOpen.current = drawerOpen
    if (opened) openedAt.current = performance.now()
    const drawer = drawerRef.current
    const active = document.activeElement
    const lost = !active || active === document.body
    const inside = Boolean(drawer?.contains(active))
    if (closed && (lost || inside)) {
      if (tabStopId) rowRefs.current.get(tabStopId)?.focus({ preventScroll: true })
    } else if (drawerOpen && !inside && (opened || narrow || lost)) {
      drawer?.focus({ preventScroll: true })
    }
    // Rows moving under an open drawer are not a reason to move focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerOpen, selectedNodeId, drawerTab, narrow])

  return (
    <div className="sw-bp-map-shell" data-bp-panel="map" data-drawer-open={drawerOpen ? 'true' : 'false'}>
      <div className="sw-bp-map-main">
        <div className="sw-bp-toolbar">
          <div className="sw-bp-search-wrap">
            <Search size={14} className="sw-bp-search-icon" aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              className="sw-bp-search-input"
              aria-label="搜索功能地图"
              placeholder="搜索功能、入口、验收说明或页签"
              value={searchQuery}
              onChange={event => onSearchQueryChange(event.target.value)}
            />
          </div>

          <div className="sw-bp-toolbar-right">
            <div className="sw-bp-filter-select">
              <Select
                label="验收状态筛选"
                value={statusFilter}
                options={STATUS_FILTER_OPTIONS}
                onValueChange={onStatusFilterChange}
              />
            </div>

            <button
              type="button"
              className="sw-bp-btn-subtle"
              onClick={() => collapseBelow(1)}
            >
              收至二级
            </button>
            <button
              type="button"
              className="sw-bp-btn-subtle"
              onClick={() => collapseBelow(2)}
            >
              收至三级
            </button>
            <button
              type="button"
              className="sw-bp-btn-subtle"
              onClick={() => onCollapsedIdsChange(new Set())}
            >
              展开全部
            </button>
          </div>
        </div>

        <div className="sw-bp-tree-wrap">
          <div
            className="sw-bp-tree-table"
            role="treegrid"
            aria-label="功能地图树表"
          >
            <div className="sw-bp-tree-header" role="row">
              <div className="sw-bp-th" role="columnheader">功能</div>
              <div className="sw-bp-th" role="columnheader">界面形式 / 验收说明</div>
              <div className="sw-bp-th" role="columnheader">页签</div>
              <div className="sw-bp-th" role="columnheader">验收状态</div>
              <div className="sw-bp-th" role="columnheader">参考标杆</div>
            </div>

            {visibleRows.map((entry, index) => {
              const { node, depth, isLeaf } = entry
              const gate = evaluateLeafGateStatus(node, gateOptions)
              const isCollapsed = collapsedIds.has(node.id)
              const isSelected = anchorRowId === node.id
              const tabs = node.tabs ?? []

              return (
                <div
                  key={node.id}
                  ref={element => {
                    if (element) rowRefs.current.set(node.id, element)
                    else rowRefs.current.delete(node.id)
                  }}
                  role="row"
                  tabIndex={tabStopId === node.id ? 0 : -1}
                  aria-level={depth + 1}
                  aria-expanded={!isLeaf ? !isCollapsed : undefined}
                  aria-selected={isSelected}
                  className="sw-bp-tree-row"
                  data-depth={depth}
                  data-leaf={isLeaf ? 'true' : 'false'}
                  data-selected={isSelected ? 'true' : 'false'}
                  onClick={() => onSelectNode(node.id)}
                  onFocus={() => setActiveRowId(node.id)}
                  onKeyDown={event => handleRowKeyDown(event, index)}
                >
                  <div
                    className="sw-bp-td sw-bp-td-structure"
                    role="gridcell"
                    style={{ '--bp-depth': depth } as React.CSSProperties}
                  >
                    {!isLeaf ? (
                      <button
                        type="button"
                        className="sw-bp-tree-toggle"
                        tabIndex={-1}
                        aria-label={isCollapsed ? `展开 ${node.title}` : `收起 ${node.title}`}
                        onClick={event => {
                          event.stopPropagation()
                          rowRefs.current.get(node.id)?.focus({ preventScroll: true })
                          toggleCollapse(node.id)
                        }}
                      >
                        {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      </button>
                    ) : (
                      <span className="sw-bp-leaf-dot" aria-hidden="true" />
                    )}

                    <span className="sw-bp-node-title-wrap">
                      <span className="sw-bp-node-title">{node.title}</span>
                      {node.summary && (
                        <span className="sw-bp-node-summary">{node.summary}</span>
                      )}
                    </span>
                  </div>

                  <div className="sw-bp-td sw-bp-td-view" role="gridcell">
                    <span className="sw-bp-view-form">{node.viewForm ?? '—'}</span>
                    {isLeaf && (
                      <span
                        className="sw-bp-contract-meta"
                        data-complete={gate.hasCompleteContract ? 'true' : 'false'}
                      >
                        验收说明 {gate.completedContractSections}/{BLUEPRINT_CONTRACT_SECTIONS.length}
                      </span>
                    )}
                  </div>

                  <div className="sw-bp-td sw-bp-td-tabs" role="gridcell">
                    {tabs.length > 0 ? (
                      <div className="sw-bp-chip-list">
                        {tabs.map(tab => (
                          <span key={tab} className="sw-bp-chip">{tab}</span>
                        ))}
                      </div>
                    ) : (
                      <span className="sw-bp-muted">—</span>
                    )}
                  </div>

                  <div className="sw-bp-td sw-bp-td-status" role="gridcell">
                    {isLeaf ? (
                      <span
                        className="sw-bp-pill"
                        data-tone={statusTone(gate.verificationStatus)}
                        data-bp-verification-status={gate.verificationStatus}
                      >
                        {formatVerificationStatusLabel(gate.verificationStatus)}
                      </span>
                    ) : (
                      <span className="sw-bp-muted">
                        {formatLevelBadge(depth, false)}
                      </span>
                    )}
                  </div>

                  <div className="sw-bp-td sw-bp-td-bench" role="gridcell">
                    {isLeaf ? (
                      <span
                        className="sw-bp-bench-badge"
                        data-met={gate.benchmarkMet ? 'true' : 'false'}
                      >
                        {formatBenchmarkBadge(gate)}
                      </span>
                    ) : (
                      <span className="sw-bp-muted">—</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
          {visibleRows.length === 0 && (
            <div className="sw-bp-empty-note" data-bp-empty="true">
              <span role="status">{isFiltering ? '没有符合条件的功能。' : '暂无功能。'}</span>
              {isFiltering && (
                <button type="button" className="sw-bp-btn-subtle" onClick={clearFilters}>
                  清除筛选
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {selectedEntry && selectedGate && (
        <Dialog open={drawerOpen} modal={narrow} onOpenChange={open => { if (!open) closeDrawer() }}>
          <DialogOverlay className="sw-bp-drawer-backdrop" data-bp-drawer-backdrop="true" />
          <DialogPrimitive.Content
            ref={drawerRef}
            tabIndex={-1}
            className="sw-bp-drawer"
            role={narrow ? 'dialog' : 'complementary'}
            aria-modal={narrow || undefined}
            aria-label="功能详情抽屉"
            aria-describedby={undefined}
            data-bp-drawer="true"
            onKeyDown={handleDrawerKeyDown}
            // Radix mounts the panel after the effect above has run, so a fresh opening is focused
            // here. The effect covers record changes and reopening during the exit.
            onOpenAutoFocus={event => {
              event.preventDefault()
              drawerRef.current?.focus({ preventScroll: true })
            }}
            onCloseAutoFocus={event => event.preventDefault()}
            // A drawer still on its way out reports a press on a row only after the click has opened
            // it again. A press from before the opening is not a reason to close.
            onInteractOutside={event => {
              if (!narrow || event.detail.originalEvent.timeStamp < openedAt.current) event.preventDefault()
            }}
          >
            {/* Radix loops Tab inside every dialog. A side panel has to let it out. */}
            <div className="sw-bp-drawer-frame" onKeyDown={event => {
              if (!narrow && event.key === 'Tab') event.stopPropagation()
            }}>
            <div className="sw-bp-drawer-head">
              <div className="sw-bp-drawer-meta">
                <span className="sw-bp-level-badge">
                  {formatLevelBadge(selectedEntry.depth, selectedEntry.isLeaf)}
                </span>
                {selectedEntry.pathTitles.length > 1 && (
                  <nav className="sw-bp-breadcrumb" aria-label="功能路径">
                    <button
                      type="button"
                      className="sw-bp-breadcrumb-link"
                      title="返回上级"
                      onClick={() => switchTo(selectedEntry.parentId ?? undefined)}
                    >
                      {selectedEntry.pathTitles.slice(0, -1).join(' / ')}
                    </button>
                  </nav>
                )}
              </div>
              <div className="sw-bp-drawer-actions">
                <button
                  type="button"
                  className="sw-bp-icon-btn"
                  aria-label="上一项"
                  aria-keyshortcuts="ArrowUp"
                  aria-disabled={!previousId}
                  title="上一项（↑）"
                  onClick={() => switchTo(previousId)}
                >
                  <ChevronUp size={16} />
                </button>
                <button
                  type="button"
                  className="sw-bp-icon-btn"
                  aria-label="下一项"
                  aria-keyshortcuts="ArrowDown"
                  aria-disabled={!nextId}
                  title="下一项（↓）"
                  onClick={() => switchTo(nextId)}
                >
                  <ChevronDown size={16} />
                </button>
                <button
                  type="button"
                  className="sw-bp-icon-btn"
                  aria-label="关闭详情抽屉"
                  title="关闭（Esc）"
                  onClick={closeDrawer}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="sw-bp-drawer-title-block">
              <h3 className="sw-bp-drawer-title">{selectedEntry.node.title}</h3>
              {selectedEntry.node.summary && (
                <p className="sw-bp-drawer-summary">{selectedEntry.node.summary}</p>
              )}
            </div>

            <BlueprintTabs
              idBase={drawerId}
              label="详情抽屉页签"
              items={DRAWER_TABS}
              value={drawerTab}
              onChange={onDrawerTabChange}
              className="sw-bp-drawer-tabs"
              tabClassName="sw-bp-drawer-tab"
            />

            <div
              ref={drawerBodyRef}
              className="sw-bp-drawer-body"
              tabIndex={0}
              role="tabpanel"
              id={`${drawerId}-panel-${drawerTab}`}
              aria-labelledby={`${drawerId}-tab-${drawerTab}`}
            >
              {drawerTab === 'contract' && (
                <div className="sw-bp-drawer-section-stack" data-bp-drawer-panel="contract">
                  {selectedEntry.isLeaf ? (
                    <div
                      className="sw-bp-gate-banner"
                      data-tone={statusTone(selectedGate.verificationStatus)}
                      data-bp-gate-status={selectedGate.effectiveStatus}
                      data-bp-verification-status={selectedGate.verificationStatus}
                    >
                      <div className="sw-bp-gate-banner-title">
                        {formatVerificationStatusLabel(selectedGate.verificationStatus)}
                      </div>
                      <div className="sw-bp-gate-banner-desc">
                        {selectedGate.verificationStatus === 'invariant_proven' &&
                          '验收说明完整，关键规则已通过严格验证，相关代码此后没有改动。'}
                        {selectedGate.verificationStatus === 'closed' &&
                          '验收说明完整，已附实际操作的验证材料，相关代码此后没有改动。'}
                        {selectedGate.verificationStatus === 'unit_only' &&
                          '目前只有单元测试，还需要在真实界面中操作验证，并覆盖不同角色。'}
                        {selectedGate.verificationStatus === 'stale' &&
                          '上次验证之后相关代码有改动，原有验证材料已失效。'}
                        {selectedGate.verificationStatus === 'needs_evidence' && (
                          <>
                            {selectedGate.downgraded ? '已标记完成，但还缺少：' : '还缺少：'}
                            {[
                              !selectedGate.hasEvidence && '验证材料',
                              ...selectedGate.missingContractSections,
                            ].filter(Boolean).join('、') || '有效的验证材料'}
                          </>
                        )}
                        {selectedGate.verificationStatus !== 'invariant_proven' &&
                          selectedGate.verificationStatus !== 'closed' &&
                          selectedGate.verificationStatus !== 'unit_only' &&
                          selectedGate.verificationStatus !== 'stale' &&
                          selectedGate.verificationStatus !== 'needs_evidence' &&
                          `验收说明已填写 ${selectedGate.completedContractSections}/${BLUEPRINT_CONTRACT_SECTIONS.length} 项。`}
                      </div>
                    </div>
                  ) : (
                    <ContainerSummary
                      entry={selectedEntry}
                      childEntries={childEntries}
                      gateOptions={gateOptions}
                      onSelect={nodeId => switchTo(nodeId, 'contract')}
                    />
                  )}

                  {selectedGate.isStale && (
                    <div
                      className="sw-bp-stale-alert"
                      role="alert"
                      data-bp-stale-alert="true"
                    >
                      <div className="sw-bp-stale-alert-title">代码已改动</div>
                      <div className="sw-bp-stale-alert-desc">
                        {selectedEntry.node.verifiedCommit
                          ? `版本 ${selectedEntry.node.verifiedCommit} 通过验证之后，相关代码又有改动，需要重新验证。`
                          : '上次通过验证之后，相关代码又有改动，需要重新验证。'}
                      </div>
                    </div>
                  )}

                  {(selectedEntry.isLeaf ||
                    selectedEntry.node.evidenceTier ||
                    selectedEntry.node.verifiedCommit ||
                    (selectedEntry.node.coveredPaths?.length ?? 0) > 0) && (
                    <section className="sw-bp-meta-card" data-bp-evidence-meta="true">
                      {(selectedEntry.isLeaf || selectedEntry.node.evidenceTier) && (
                        <div className="sw-bp-meta-row">
                          <span className="sw-bp-meta-label">验证方式</span>
                          <span
                            className="sw-bp-pill"
                            data-tone={
                              selectedGate.evidenceTier === 'L3' || selectedGate.evidenceTier === 'L2'
                                ? 'closed'
                                : selectedGate.evidenceTier === 'L1'
                                  ? 'unit'
                                  : 'warning'
                            }
                            data-bp-evidence-tier={selectedGate.evidenceTier}
                          >
                            {formatEvidenceTierLabel(selectedGate.evidenceTier)}
                          </span>
                        </div>
                      )}
                      {selectedEntry.node.verifiedCommit && (
                        <div className="sw-bp-meta-row">
                          <span className="sw-bp-meta-label">验证版本</span>
                          <code className="sw-bp-code" data-bp-verified-commit="true">
                            {selectedEntry.node.verifiedCommit}
                          </code>
                        </div>
                      )}
                      {selectedEntry.node.coveredPaths && selectedEntry.node.coveredPaths.length > 0 && (
                        <div className="sw-bp-meta-paths">
                          <span className="sw-bp-meta-label">相关代码</span>
                          <ul className="sw-bp-path-list" data-bp-covered-paths="true">
                            {selectedEntry.node.coveredPaths.map(pathItem => (
                              <li key={pathItem}>
                                <code className="sw-bp-code">{pathItem}</code>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </section>
                  )}

                  {BLUEPRINT_CONTRACT_SECTIONS.map(section => (
                    <ContractSection
                      key={section.key}
                      title={section.label}
                      items={selectedEntry.node.contract?.[section.key]}
                      hideWhenEmpty={!selectedEntry.isLeaf}
                    />
                  ))}

                  {hasAnyEntryCoverage(selectedEntry.node.entryCoverage) && (
                    <section className="sw-bp-contract-block" data-bp-entry-coverage="true">
                      <h4 className="sw-bp-contract-heading">各入口的支持情况</h4>
                      <div className="sw-bp-grid-table sw-bp-grid-entry">
                        <div className="sw-bp-grid-row sw-bp-grid-head">
                          <div className="sw-bp-grid-cell">入口</div>
                          <div className="sw-bp-grid-cell">说明</div>
                        </div>
                        {ENTRY_COVERAGE_FIELDS.map(field => {
                          const val = selectedEntry.node.entryCoverage?.[field.key]?.trim()
                          return (
                            <div key={field.key} className="sw-bp-grid-row">
                              <div className="sw-bp-grid-cell sw-bp-cell-strong">{field.label}</div>
                              <div className="sw-bp-grid-cell">
                                {val ? val : <span className="sw-bp-muted">—</span>}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  )}

                  {selectedEntry.node.personaMatrix && selectedEntry.node.personaMatrix.length > 0 && (
                    <section className="sw-bp-contract-block" data-bp-persona-matrix="true">
                      <h4 className="sw-bp-contract-heading">不同角色的预期与实测</h4>
                      <div className="sw-bp-grid-table sw-bp-grid-persona">
                        <div className="sw-bp-grid-row sw-bp-grid-head">
                          <div className="sw-bp-grid-cell">角色</div>
                          <div className="sw-bp-grid-cell">预期行为</div>
                          <div className="sw-bp-grid-cell">实测结果</div>
                          <div className="sw-bp-grid-cell">结论</div>
                        </div>
                        {selectedEntry.node.personaMatrix.map((row, idx) => {
                          const resultTone =
                            row.passed === true ? 'closed' : row.passed === false ? 'blocked' : 'planned'
                          const resultLabel =
                            row.passed === true ? '通过' : row.passed === false ? '未通过' : '待测'
                          return (
                            <div key={`${row.persona}-${idx}`} className="sw-bp-grid-row">
                              <div className="sw-bp-grid-cell sw-bp-cell-strong">
                                {formatPersonaLabel(row)}
                              </div>
                              <div className="sw-bp-grid-cell">{row.expected}</div>
                              <div className="sw-bp-grid-cell">
                                {row.actual && row.actual.trim().length > 0 ? (
                                  row.actual
                                ) : (
                                  <span className="sw-bp-muted">—</span>
                                )}
                              </div>
                              <div className="sw-bp-grid-cell">
                                <span className="sw-bp-pill" data-tone={resultTone}>
                                  {resultLabel}
                                </span>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  )}

                  {(selectedEntry.isLeaf || (selectedEntry.node.evidences?.length ?? 0) > 0) && (
                    <div className="sw-bp-contract-block">
                      <h4 className="sw-bp-contract-heading">验证材料</h4>
                      {(selectedEntry.node.evidences?.length ?? 0) === 0 ? (
                        <div className="sw-bp-empty-inline">暂无验证材料。</div>
                      ) : (
                        <ul className="sw-bp-evidence-list">
                          {selectedEntry.node.evidences!.map(ev => (
                            <li key={ev.id} className="sw-bp-evidence-card">
                              <div className="sw-bp-evidence-head">
                                <strong>{ev.title}</strong>
                                {ev.kind && <span className="sw-bp-chip">{ev.kind}</span>}
                              </div>
                              {ev.summary && <p className="sw-bp-evidence-desc">{ev.summary}</p>}
                              {(ev.verifiedAt || ev.artifactRef) && (
                                <div className="sw-bp-evidence-meta">
                                  {ev.verifiedAt && <span>{ev.verifiedAt}</span>}
                                  {ev.artifactRef && <span>{ev.artifactRef}</span>}
                                </div>
                              )}
                              {ev.imageUrl && (
                                <EvidenceThumbnail
                                  imageUrl={ev.imageUrl}
                                  title={ev.title}
                                  summary={ev.summary}
                                  verifiedAt={ev.verifiedAt}
                                  onOpenLightbox={onOpenLightbox}
                                />
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}

              {drawerTab === 'benchmarks' && (
                <div className="sw-bp-drawer-section-stack" data-bp-drawer-panel="benchmarks">
                  {selectedEntry.isLeaf ? (
                    <div className="sw-bp-bench-summary" data-bp-bench-summary="true">
                      <div className="sw-bp-bench-summary-main">
                        <span>
                          云原生产品 {selectedGate.gen3BenchmarkCount}/{BLUEPRINT_GEN3_BENCHMARK_TARGET} · 截图{' '}
                          {selectedGate.benchmarkScreenshotCount}/{selectedGate.benchmarkCount}
                        </span>
                        {selectedGate.benchmarkVisualMet ? (
                          <span
                            className="sw-bp-pill"
                            data-tone="closed"
                            data-bp-bench-visual-status="met"
                          >
                            已达标
                          </span>
                        ) : (
                          <span
                            className="sw-bp-pill"
                            data-tone="warning"
                            data-bp-bench-visual-status="missing_screenshot"
                          >
                            缺少截图
                          </span>
                        )}
                      </div>
                      <span className="sw-bp-muted">共 {selectedGate.benchmarkCount} 个标杆</span>
                    </div>
                  ) : (
                    <ContainerBenchmarks
                      entry={selectedEntry}
                      childEntries={childEntries}
                      gateOptions={gateOptions}
                      onSelect={nodeId => switchTo(nodeId, 'benchmarks')}
                    />
                  )}

                  {(selectedEntry.node.benchmarks?.length ?? 0) === 0 ? (
                    selectedEntry.isLeaf && <div className="sw-bp-empty-inline">暂无参考标杆。</div>
                  ) : (
                    <div className="sw-bp-bench-list">
                      {selectedEntry.node.benchmarks!.map(bench => (
                        <BenchmarkCard
                          key={bench.id}
                          bench={bench}
                          onOpenLightbox={onOpenLightbox}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              {drawerTab === 'siblings' && (
                <div className="sw-bp-drawer-section-stack" data-bp-drawer-panel="siblings">
                  {siblingEntries.length <= 1 ? (
                    <div className="sw-bp-empty-inline">当前模块下无其他同级功能。</div>
                  ) : (
                    <NodeList
                      entries={siblingEntries}
                      currentId={selectedEntry.node.id}
                      gateOptions={gateOptions}
                      onSelect={nodeId => switchTo(nodeId, 'contract')}
                    />
                  )}
                </div>
              )}
            </div>
            </div>
          </DialogPrimitive.Content>
        </Dialog>
      )}
    </div>
  )
}

/** 抽屉内统一的可点击节点清单：叶子给出自身状态，容器给出后代叶子的聚合计数。 */
function NodeList({
  entries,
  currentId,
  metric = 'status',
  gateOptions,
  onSelect,
}: {
  entries: readonly FlattenedBlueprintNode[]
  currentId?: string
  metric?: 'status' | 'benchmark'
  gateOptions?: BlueprintGateEvaluationOptions
  onSelect: (nodeId: string) => void
}) {
  const renderBadge = ({ node, isLeaf }: FlattenedBlueprintNode) => {
    if (!isLeaf) {
      const summary = summarizeContainer(node, gateOptions)
      return (
        <span className="sw-bp-sibling-count">
          {metric === 'benchmark' ? `达标 ${summary.benchmarkMet}` : `已完成 ${summary.closed}`}/{summary.total}
        </span>
      )
    }
    const gate = evaluateLeafGateStatus(node, gateOptions)
    return metric === 'benchmark' ? (
      <span className="sw-bp-bench-badge" data-met={gate.benchmarkMet ? 'true' : 'false'}>
        {formatBenchmarkBadge(gate)}
      </span>
    ) : (
      <span className="sw-bp-pill" data-tone={statusTone(gate.verificationStatus)}>
        {formatVerificationStatusLabel(gate.verificationStatus)}
      </span>
    )
  }

  return (
    <ul className="sw-bp-sibling-list">
      {entries.map(entry => (
        <li key={entry.node.id}>
          <button
            type="button"
            className="sw-bp-sibling-item"
            data-current={entry.node.id === currentId ? 'true' : 'false'}
            data-bp-node-link={entry.node.id}
            onClick={() => onSelect(entry.node.id)}
          >
            <span className="sw-bp-sibling-title">{entry.node.title}</span>
            {renderBadge(entry)}
          </button>
        </li>
      ))}
    </ul>
  )
}

interface ContainerPanelProps {
  entry: FlattenedBlueprintNode
  childEntries: readonly FlattenedBlueprintNode[]
  gateOptions?: BlueprintGateEvaluationOptions
  onSelect: (nodeId: string) => void
}

function ContainerSummary({ entry, childEntries, gateOptions, onSelect }: ContainerPanelProps) {
  const summary = React.useMemo(() => summarizeContainer(entry.node, gateOptions), [entry.node, gateOptions])
  const percent = (count: number) => (summary.total > 0 ? Math.round((count / summary.total) * 100) : 0)
  const stats = [
    { key: 'closed', label: '已完成', count: summary.closed },
    { key: 'contract', label: '说明完整', count: summary.contractComplete },
    { key: 'benchmark', label: '标杆达标', count: summary.benchmarkMet },
  ]

  return (
    <>
      <section className="sw-bp-container-summary" aria-label="下辖功能进度" data-bp-container-summary="true">
        <dl className="sw-bp-container-stats">
          <div className="sw-bp-container-stat" data-bp-stat="total">
            <dt>功能总数</dt>
            <dd>{summary.total}</dd>
          </div>
          {stats.map(stat => (
            <div key={stat.key} className="sw-bp-container-stat" data-bp-stat={stat.key}>
              <dt>{stat.label}</dt>
              <dd>
                {stat.count}
                <span>/{summary.total} · {percent(stat.count)}%</span>
              </dd>
            </div>
          ))}
        </dl>
        <div className="sw-bp-progress-track" aria-hidden="true">
          {summary.segments.filter(segment => segment.count > 0).map(segment => (
            <div
              key={segment.label}
              className="sw-bp-progress-seg"
              data-tone={segment.tone}
              style={{ width: `${(segment.count / summary.total) * 100}%` }}
            />
          ))}
        </div>
        <div className="sw-bp-legend">
          {summary.segments.filter(segment => segment.alwaysShow || segment.count > 0).map(segment => (
            <span key={segment.label} className="sw-bp-legend-item" data-bp-segment={segment.statuses[0]}>
              <span className="sw-bp-legend-swatch" data-tone={segment.tone} aria-hidden="true" />
              {segment.label}
              <span className="sw-bp-legend-count">{segment.count}</span>
            </span>
          ))}
        </div>
      </section>

      <section className="sw-bp-contract-block" data-bp-container-children="true">
        <h4 className="sw-bp-contract-heading">下属功能（{childEntries.length}）</h4>
        <NodeList entries={childEntries} gateOptions={gateOptions} onSelect={onSelect} />
      </section>
    </>
  )
}

function ContainerBenchmarks({ entry, childEntries, gateOptions, onSelect }: ContainerPanelProps) {
  const summary = React.useMemo(() => summarizeContainer(entry.node, gateOptions), [entry.node, gateOptions])
  return (
    <section className="sw-bp-contract-block" data-bp-container-benchmarks="true">
      <h4 className="sw-bp-contract-heading">下属功能的参考标杆</h4>
      <p className="sw-bp-muted sw-bp-container-note">
        {summary.total} 项功能中，{summary.benchmarkCovered} 项已有标杆，{summary.benchmarkMet} 项达标。
      </p>
      <NodeList entries={childEntries} metric="benchmark" gateOptions={gateOptions} onSelect={onSelect} />
    </section>
  )
}

function BenchmarkCard({
  bench,
  onOpenLightbox,
}: {
  bench: BlueprintBenchmarkEvidence
  onOpenLightbox: (item: BlueprintLightboxItem) => void
}) {
  const safeImageUrl = isSafeBlueprintImageUrl(bench.imageUrl) ? bench.imageUrl!.trim() : undefined
  const safeExternalUrl = isSafeExternalHttpsUrl(bench.videoUrl)
    ? bench.videoUrl!.trim()
    : isSafeExternalHttpsUrl(bench.referenceUrl)
      ? bench.referenceUrl!.trim()
      : undefined
  const sourceLabel = formatBenchmarkSourceLabel(bench.sourceType)
  const timestamp = bench.timestamp?.trim() || undefined
  const sourceTimeText = [sourceLabel, timestamp].filter(Boolean).join(' · ')
  const capturedAt = bench.capturedAt?.trim() || undefined

  const [imgFailed, setImgFailed] = React.useState(false)

  React.useEffect(() => {
    setImgFailed(false)
  }, [safeImageUrl])

  return (
    <article className="sw-bp-bench-card" data-bp-bench-card={bench.id}>
      <div className="sw-bp-evidence-head">
        <strong>{bench.product}</strong>
        <span className="sw-bp-chip">{ERA_LABELS[bench.era]}</span>
      </div>
      <p className="sw-bp-evidence-desc">{bench.summary}</p>
      {bench.caption && <div className="sw-bp-evidence-meta">{bench.caption}</div>}
      {(sourceTimeText || capturedAt || safeExternalUrl) && (
        <div className="sw-bp-bench-meta-row">
          <div className="sw-bp-bench-meta-left">
            {sourceTimeText && (
              <span className="sw-bp-bench-source-badge" data-bp-bench-source="true">
                {sourceTimeText}
              </span>
            )}
            {capturedAt && <span className="sw-bp-muted">{capturedAt}</span>}
          </div>
          {safeExternalUrl && (
            <a
              href={safeExternalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="sw-bp-bench-ext-link"
              data-bp-bench-external-link="true"
            >
              原视频 ↗
            </a>
          )}
        </div>
      )}
      {safeImageUrl ? (
        imgFailed ? (
          <div className="sw-bp-bench-thumb-fallback" data-bp-bench-img-error="true">
            截图加载失败，请稍后重试
          </div>
        ) : (
          <button
            type="button"
            className="sw-bp-thumb-btn sw-bp-bench-thumb-btn"
            aria-label={`放大查看 ${bench.product} 标杆截图`}
            onClick={event => {
              // Safari leaves focus elsewhere on click, and the preview returns to the focused element.
              event.currentTarget.focus()
              onOpenLightbox({
                imageUrl: safeImageUrl,
                title: bench.product,
                caption: bench.caption ?? bench.summary,
                meta: ERA_LABELS[bench.era],
                sourceLabel: sourceLabel || undefined,
                timestamp,
                externalUrl: safeExternalUrl,
              })
            }}
          >
            <BlueprintImage
              src={safeImageUrl}
              alt={bench.product}
              className="sw-bp-thumb-img sw-bp-bench-thumb-img"
              onError={() => setImgFailed(true)}
            />
          </button>
        )
      ) : (
        <div className="sw-bp-bench-missing-shot" data-bp-bench-missing-screenshot="true">
          暂无截图
        </div>
      )}
    </article>
  )
}

function EvidenceThumbnail({
  imageUrl,
  title,
  summary,
  verifiedAt,
  onOpenLightbox,
}: {
  imageUrl: string
  title: string
  summary?: string
  verifiedAt?: string
  onOpenLightbox: (item: BlueprintLightboxItem) => void
}) {
  const safeImageUrl = isSafeBlueprintImageUrl(imageUrl) ? imageUrl.trim() : undefined
  const [imgFailed, setImgFailed] = React.useState(false)

  React.useEffect(() => {
    setImgFailed(false)
  }, [safeImageUrl])

  if (!safeImageUrl) return null
  if (imgFailed) {
    return (
      <div className="sw-bp-bench-thumb-fallback" data-bp-evidence-img-error="true">
        截图加载失败，请稍后重试
      </div>
    )
  }

  return (
    <button
      type="button"
      className="sw-bp-thumb-btn"
      onClick={event => {
        event.currentTarget.focus()
        onOpenLightbox({
          imageUrl: safeImageUrl,
          title,
          caption: summary,
          meta: verifiedAt,
        })
      }}
    >
      <BlueprintImage
        src={safeImageUrl}
        alt={title}
        className="sw-bp-thumb-img"
        onError={() => setImgFailed(true)}
      />
    </button>
  )
}

function ContractSection({
  title,
  items,
  hideWhenEmpty,
}: {
  title: string
  items?: readonly string[]
  hideWhenEmpty?: boolean
}) {
  const validItems = (items ?? []).filter(item => item.trim().length > 0)
  if (hideWhenEmpty && validItems.length === 0) return null
  return (
    <section className="sw-bp-contract-block">
      <h4 className="sw-bp-contract-heading">{title}</h4>
      {validItems.length === 0 ? (
        <div className="sw-bp-empty-inline">未填写</div>
      ) : (
        <ul className="sw-bp-contract-list">
          {validItems.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      )}
    </section>
  )
}
