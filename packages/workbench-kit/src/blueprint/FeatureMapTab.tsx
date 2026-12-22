import * as React from 'react'
import { ChevronDown, ChevronRight, ChevronUp, Search, X } from 'lucide-react'
import { Select } from '../controls'
import { BlueprintImage } from './BlueprintImage'
import {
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
  BlueprintAcceptanceContract,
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
  onToggleCollapse: (nodeId: string) => void
  onCollapseToLevel2: (idsToCollapse: string[]) => void
  onCollapseToLevel3: (idsToCollapse: string[]) => void
  onExpandAll: () => void
  selectedNodeId: string | null
  onSelectNode: (nodeId: string | null) => void
  drawerTab: BlueprintDrawerTabId
  onDrawerTabChange: (tab: BlueprintDrawerTabId) => void
  onOpenLightbox: (item: BlueprintLightboxItem) => void
  /** 图片预览打开时，抽屉让出 Esc / 方向键 / Tab。 */
  lightboxOpen?: boolean
}

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: BlueprintVerificationStatus | 'all'
  label: string
}> = [
  { value: 'all', label: '全部状态' },
  { value: 'invariant_proven', label: '不变式已证' },
  { value: 'closed', label: '已闭环' },
  { value: 'unit_only', label: '仅单测' },
  { value: 'stale', label: '已漂移' },
  { value: 'needs_evidence', label: '待补实证' },
  { value: 'in_progress', label: '进行中' },
  { value: 'planned', label: '规划中' },
  { value: 'blocked', label: '受阻' },
]

const ENTRY_COVERAGE_FIELDS: ReadonlyArray<{
  key: keyof BlueprintEntryCoverage
  label: string
}> = [
  { key: 'page', label: '页面' },
  { key: 'drawer', label: '抽屉' },
  { key: 'detail', label: '详情' },
  { key: 'mcp', label: 'MCP' },
  { key: 'sync', label: '同步' },
]

const CONTRACT_SECTIONS: ReadonlyArray<{ key: keyof BlueprintAcceptanceContract; title: string }> = [
  { key: 'observableBehaviors', title: '一、可观测行为子项' },
  { key: 'userEntrypoints', title: '二、全部用户入口' },
  { key: 'preconditionsAndSteps', title: '三、前置条件与可执行验收步骤' },
  { key: 'knownPitfallsAndRedlines', title: '四、已知陷阱与防回归红线' },
]

const ERA_LABELS: Record<BlueprintBenchmarkEra, string> = {
  gen1: '第一代 · 传统套件',
  gen2: '第二代 · 协作平台',
  gen3: '第三代 · 云原生标杆',
}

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

/** 容器节点的聚合分布口径：不变式已证并入已闭环，其余与叶子徽章一致。 */
const CONTAINER_SEGMENTS: ReadonlyArray<{
  label: string
  statuses: readonly BlueprintVerificationStatus[]
  alwaysShow?: boolean
}> = [
  { label: '已闭环', statuses: ['closed', 'invariant_proven'], alwaysShow: true },
  { label: '仅单测', statuses: ['unit_only'] },
  { label: '已漂移', statuses: ['stale'] },
  { label: '待补实证', statuses: ['needs_evidence'], alwaysShow: true },
  { label: '进行中', statuses: ['in_progress'], alwaysShow: true },
  { label: '规划中', statuses: ['planned'], alwaysShow: true },
  { label: '受阻', statuses: ['blocked'] },
]

const DRAWER_FOCUSABLE = 'a[href], button:not([disabled]), [tabindex="0"]'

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
  if (row.persona === 'anonymous_or_denied') return '匿名 / 无权拒绝'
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
  onToggleCollapse,
  onCollapseToLevel2,
  onCollapseToLevel3,
  onExpandAll,
  selectedNodeId,
  onSelectNode,
  drawerTab,
  onDrawerTabChange,
  onOpenLightbox,
  lightboxOpen = false,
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

  const visibleRows = React.useMemo(() => {
    const flat = flattenBlueprintTree(filteredTree)
    const isFiltering = searchQuery.trim().length > 0 || statusFilter !== 'all'
    if (isFiltering) return flat
    return flat.filter(item => item.ancestorIds.every(ancestorId => !collapsedIds.has(ancestorId)))
  }, [filteredTree, collapsedIds, searchQuery, statusFilter])

  const level2CollapsibleIds = React.useMemo(
    () => fullFlat.filter(item => !item.isLeaf && item.depth >= 1).map(item => item.node.id),
    [fullFlat],
  )

  const level3CollapsibleIds = React.useMemo(
    () => fullFlat.filter(item => !item.isLeaf && item.depth >= 2).map(item => item.node.id),
    [fullFlat],
  )

  const selectedEntry = selectedNodeId ? (fullById.get(selectedNodeId) ?? null) : null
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

  const drawerOpen = Boolean(selectedEntry)
  const drawerRef = React.useRef<HTMLElement | null>(null)
  const drawerBodyRef = React.useRef<HTMLDivElement | null>(null)
  const rowRefs = React.useRef(new Map<string, HTMLDivElement>())
  const [lastRowId, setLastRowId] = React.useState<string | null>(null)

  const visibleIds = React.useMemo(() => visibleRows.map(entry => entry.node.id), [visibleRows])

  // 从容器清单进入被收起的子项时，高亮与焦点落在最近的可见祖先行，不为此展开树表。
  const anchorRowId = React.useMemo(() => {
    if (!selectedEntry) return null
    const visible = new Set(visibleIds)
    return [selectedEntry.node.id, ...[...selectedEntry.ancestorIds].reverse()].find(id => visible.has(id)) ?? null
  }, [selectedEntry, visibleIds])

  const returnRowId = anchorRowId ?? lastRowId
  const focusableRowId = returnRowId && visibleIds.includes(returnRowId) ? returnRowId : visibleIds[0]

  // 上下切换优先沿树表可见顺序；当前节点不在可见行中时退回同级顺序。
  const stepIds = selectedEntry
    ? visibleIds.includes(selectedEntry.node.id) ? visibleIds : selectedEntry.siblingIds
    : []
  const stepIndex = selectedEntry ? stepIds.indexOf(selectedEntry.node.id) : -1
  const previousId = stepIndex > 0 ? stepIds[stepIndex - 1] : undefined
  const nextId = stepIndex >= 0 ? stepIds[stepIndex + 1] : undefined

  const openFromRow = (nodeId: string) => {
    setLastRowId(nodeId)
    onSelectNode(nodeId)
    onDrawerTabChange('contract')
  }

  const switchTo = (nodeId: string | undefined, tab: BlueprintDrawerTabId = drawerTab) => {
    if (!nodeId) return
    onSelectNode(nodeId)
    onDrawerTabChange(tab)
    rowRefs.current.get(nodeId)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }

  const closeDrawer = () => {
    setLastRowId(returnRowId)
    onSelectNode(null)
    if (returnRowId) rowRefs.current.get(returnRowId)?.focus({ preventScroll: true })
  }

  const handleDrawerKey = (event: KeyboardEvent) => {
    if (lightboxOpen || event.defaultPrevented) return
    if (event.key === 'Escape') {
      event.preventDefault()
      closeDrawer()
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const target = event.target instanceof HTMLElement ? event.target : null

    if (event.key === 'Tab') {
      const drawer = drawerRef.current
      const focusable = drawer ? Array.from(drawer.querySelectorAll<HTMLElement>(DRAWER_FOCUSABLE)) : []
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!drawer || !first || !last) return
      const active = document.activeElement
      const outside = !drawer.contains(active)
      if (event.shiftKey && (outside || active === first || active === drawer)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (outside || active === last)) {
        event.preventDefault()
        first.focus()
      }
      return
    }

    if (event.shiftKey || target?.closest('input, textarea, select, [contenteditable="true"]')) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      switchTo(event.key === 'ArrowUp' ? previousId : nextId)
    }
  }
  const handleDrawerKeyRef = React.useRef(handleDrawerKey)
  handleDrawerKeyRef.current = handleDrawerKey

  React.useEffect(() => {
    if (!drawerOpen) return
    const listener = (event: KeyboardEvent) => handleDrawerKeyRef.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [drawerOpen])

  React.useEffect(() => {
    if (drawerBodyRef.current) {
      drawerBodyRef.current.scrollTop = 0
    }
  }, [selectedNodeId, drawerTab])

  // 打开抽屉、切换节点或关闭预览后，若焦点已不在抽屉内则收回。
  React.useEffect(() => {
    const drawer = drawerRef.current
    if (!drawerOpen || lightboxOpen || !drawer || drawer.contains(document.activeElement)) return
    drawer.focus({ preventScroll: true })
  }, [drawerOpen, selectedNodeId, drawerTab, lightboxOpen])

  return (
    <div className="sw-bp-map-shell" data-bp-panel="map" data-drawer-open={drawerOpen ? 'true' : 'false'}>
      <div className="sw-bp-map-main">
        <div className="sw-bp-toolbar">
          <div className="sw-bp-search-wrap">
            <Search size={14} className="sw-bp-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="sw-bp-search-input"
              aria-label="搜索功能地图"
              placeholder="搜索功能名称、入口、契约或页签..."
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
              onClick={() => onCollapseToLevel2(level2CollapsibleIds)}
            >
              收至二级
            </button>
            <button
              type="button"
              className="sw-bp-btn-subtle"
              onClick={() => onCollapseToLevel3(level3CollapsibleIds)}
            >
              收至三级
            </button>
            <button
              type="button"
              className="sw-bp-btn-subtle"
              onClick={onExpandAll}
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
              <div className="sw-bp-th" role="columnheader">功能地图结构</div>
              <div className="sw-bp-th" role="columnheader">视图形态 / 契约</div>
              <div className="sw-bp-th" role="columnheader">页签</div>
              <div className="sw-bp-th" role="columnheader">验收状态</div>
              <div className="sw-bp-th" role="columnheader">标杆实证</div>
            </div>

            {visibleRows.length === 0 ? (
              <div className="sw-bp-empty-note">当前筛选条件下无匹配功能节点。</div>
            ) : (
              visibleRows.map(entry => {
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
                    tabIndex={focusableRowId === node.id ? 0 : -1}
                    aria-level={depth + 1}
                    aria-expanded={!isLeaf ? !isCollapsed : undefined}
                    aria-selected={isSelected}
                    className="sw-bp-tree-row"
                    data-depth={depth}
                    data-leaf={isLeaf ? 'true' : 'false'}
                    data-selected={isSelected ? 'true' : 'false'}
                    onClick={() => openFromRow(node.id)}
                    onKeyDown={event => {
                      if (event.target !== event.currentTarget) return
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      openFromRow(node.id)
                    }}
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
                          aria-label={isCollapsed ? `展开 ${node.title}` : `收起 ${node.title}`}
                          onClick={event => {
                            event.stopPropagation()
                            onToggleCollapse(node.id)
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
                          {gate.completedContractSections}/4 契约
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
              })
            )}
          </div>
        </div>
      </div>

      {drawerOpen && (
        <div
          className="sw-bp-drawer-backdrop"
          data-bp-drawer-backdrop="true"
          aria-hidden="true"
          onClick={closeDrawer}
        />
      )}

      {selectedEntry && selectedGate && (
        <aside
          ref={drawerRef}
          tabIndex={-1}
          className="sw-bp-drawer"
          aria-label="功能详情抽屉"
          data-bp-drawer="true"
        >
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
                    onClick={() => switchTo(selectedEntry.parentId ?? undefined, 'contract')}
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

          <div className="sw-bp-drawer-tabs" role="tablist" aria-label="详情抽屉页签">
            {(
              [
                { id: 'contract', label: '验收契约与实证' },
                { id: 'benchmarks', label: '标杆实证' },
                { id: 'siblings', label: '同模块功能' },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={drawerTab === tab.id}
                className="sw-bp-drawer-tab"
                onClick={() => onDrawerTabChange(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div ref={drawerBodyRef} className="sw-bp-drawer-body" tabIndex={0} role="group" aria-label="详情内容">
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
                        '四段验收契约完整，已通过形式化不变式 / 变异验证且未发生源码漂移。'}
                      {selectedGate.verificationStatus === 'closed' &&
                        '四段验收契约完整，已附带真机实驱可复核实证材料且未发生源码漂移。'}
                      {selectedGate.verificationStatus === 'unit_only' &&
                        '当前仅具备单测实证（L1），尚缺真机实驱、三画像与 2× 实拍验证，徽章不予亮绿。'}
                      {selectedGate.verificationStatus === 'stale' &&
                        '覆盖路径源码相对上次实证基线已发生变更，当前实证已失效并强制降级，待复验。'}
                      {selectedGate.verificationStatus === 'needs_evidence' && (
                        <>
                          {selectedGate.downgraded
                            ? '声明态为已完成，但未通过无实证降级核验：'
                            : '当前尚未满足闭环条件：'}
                          {!selectedGate.hasEvidence && '缺少真实实证材料；'}
                          {selectedGate.missingContractSections.length > 0 &&
                            `缺少契约段落（${selectedGate.missingContractSections.join('、')}）`}
                        </>
                      )}
                      {selectedGate.verificationStatus !== 'invariant_proven' &&
                        selectedGate.verificationStatus !== 'closed' &&
                        selectedGate.verificationStatus !== 'unit_only' &&
                        selectedGate.verificationStatus !== 'stale' &&
                        selectedGate.verificationStatus !== 'needs_evidence' &&
                        `当前状态为「${formatVerificationStatusLabel(selectedGate.verificationStatus)}」，契约完成度 ${selectedGate.completedContractSections}/4。`}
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
                    <div className="sw-bp-stale-alert-title">源码漂移警示</div>
                    <div className="sw-bp-stale-alert-desc">
                      {selectedEntry.node.verifiedCommit
                        ? `基线提交 ${selectedEntry.node.verifiedCommit} 之后覆盖路径发生改动，需重新完成真机实证复验。`
                        : '覆盖路径源码已相对上次实证发生改动，需重新完成真机实证复验。'}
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
                        <span className="sw-bp-meta-label">实证级别</span>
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
                        <span className="sw-bp-meta-label">基线提交</span>
                        <code className="sw-bp-code" data-bp-verified-commit="true">
                          {selectedEntry.node.verifiedCommit}
                        </code>
                      </div>
                    )}
                    {selectedEntry.node.coveredPaths && selectedEntry.node.coveredPaths.length > 0 && (
                      <div className="sw-bp-meta-paths">
                        <span className="sw-bp-meta-label">覆盖路径</span>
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

                {CONTRACT_SECTIONS.map(section => (
                  <ContractSection
                    key={section.key}
                    title={section.title}
                    items={selectedEntry.node.contract?.[section.key]}
                    hideWhenEmpty={!selectedEntry.isLeaf}
                  />
                ))}

                {hasAnyEntryCoverage(selectedEntry.node.entryCoverage) && (
                  <section className="sw-bp-contract-block" data-bp-entry-coverage="true">
                    <h4 className="sw-bp-contract-heading">五入口覆盖矩阵</h4>
                    <div className="sw-bp-grid-table sw-bp-grid-entry">
                      <div className="sw-bp-grid-row sw-bp-grid-head">
                        <div className="sw-bp-grid-cell">入口类型</div>
                        <div className="sw-bp-grid-cell">覆盖说明</div>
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
                    <h4 className="sw-bp-contract-heading">三画像预期与实测矩阵</h4>
                    <div className="sw-bp-grid-table sw-bp-grid-persona">
                      <div className="sw-bp-grid-row sw-bp-grid-head">
                        <div className="sw-bp-grid-cell">画像</div>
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
                    <h4 className="sw-bp-contract-heading">真实实证材料</h4>
                    {(selectedEntry.node.evidences?.length ?? 0) === 0 ? (
                      <div className="sw-bp-empty-inline">暂未登记实证材料（截图 / E2E / 单测 / 审计）。</div>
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
                        云原生标杆 {selectedGate.gen3BenchmarkCount}/{BLUEPRINT_GEN3_BENCHMARK_TARGET} · 标杆截图{' '}
                        {selectedGate.benchmarkScreenshotCount}/{selectedGate.benchmarkCount}
                      </span>
                      {selectedGate.benchmarkVisualMet ? (
                        <span
                          className="sw-bp-pill"
                          data-tone="closed"
                          data-bp-bench-visual-status="met"
                        >
                          完全达标
                        </span>
                      ) : (
                        <span
                          className="sw-bp-pill"
                          data-tone="warning"
                          data-bp-bench-visual-status="missing_screenshot"
                        >
                          缺截图待补
                        </span>
                      )}
                    </div>
                    <span className="sw-bp-muted">共 {selectedGate.benchmarkCount} 条实证</span>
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
                  selectedEntry.isLeaf && <div className="sw-bp-empty-inline">暂未登记标杆实证。</div>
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
        </aside>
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
          {metric === 'benchmark' ? `达标 ${summary.benchmarkMet}` : `已闭环 ${summary.closed}`}/{summary.total}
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
    { key: 'closed', label: '已闭环', count: summary.closed },
    { key: 'contract', label: '契约完整', count: summary.contractComplete },
    { key: 'benchmark', label: '标杆达标', count: summary.benchmarkMet },
  ]

  return (
    <>
      <section className="sw-bp-container-summary" aria-label="下辖功能进度" data-bp-container-summary="true">
        <dl className="sw-bp-container-stats">
          <div className="sw-bp-container-stat" data-bp-stat="total">
            <dt>原子功能</dt>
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
        <h4 className="sw-bp-contract-heading">下属子功能（{childEntries.length}）</h4>
        <NodeList entries={childEntries} gateOptions={gateOptions} onSelect={onSelect} />
      </section>
    </>
  )
}

function ContainerBenchmarks({ entry, childEntries, gateOptions, onSelect }: ContainerPanelProps) {
  const summary = React.useMemo(() => summarizeContainer(entry.node, gateOptions), [entry.node, gateOptions])
  return (
    <section className="sw-bp-contract-block" data-bp-container-benchmarks="true">
      <h4 className="sw-bp-contract-heading">下属标杆覆盖</h4>
      <p className="sw-bp-muted sw-bp-container-note">
        {summary.total} 项原子功能中，{summary.benchmarkCovered} 项已登记标杆，{summary.benchmarkMet} 项达标。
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
            截图加载失败（请检查图片资源路径或稍后重试）
          </div>
        ) : (
          <button
            type="button"
            className="sw-bp-thumb-btn sw-bp-bench-thumb-btn"
            aria-label={`放大查看 ${bench.product} 标杆截图`}
            onClick={() =>
              onOpenLightbox({
                imageUrl: safeImageUrl,
                title: bench.product,
                caption: bench.caption ?? bench.summary,
                meta: ERA_LABELS[bench.era],
                sourceLabel: sourceLabel || undefined,
                timestamp,
                externalUrl: safeExternalUrl,
              })
            }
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
          未附标杆截图（待补视频抽帧或官方界面截图）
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
        截图加载失败（请检查图片资源路径或稍后重试）
      </div>
    )
  }

  return (
    <button
      type="button"
      className="sw-bp-thumb-btn"
      onClick={() =>
        onOpenLightbox({
          imageUrl: safeImageUrl,
          title,
          caption: summary,
          meta: verifiedAt,
        })
      }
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
        <div className="sw-bp-empty-inline">未填写（触发待补实证降级）</div>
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
