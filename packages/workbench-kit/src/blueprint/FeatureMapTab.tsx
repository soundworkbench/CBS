import * as React from 'react'
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react'
import { Select } from '../controls'
import {
  BLUEPRINT_GEN3_BENCHMARK_TARGET,
  evaluateLeafGateStatus,
  filterBlueprintTree,
  flattenBlueprintTree,
  formatBenchmarkBadge,
  formatGateStatusLabel,
  formatLevelBadge,
} from './gate'
import type {
  BlueprintBenchmarkEra,
  BlueprintEffectiveGateStatus,
  BlueprintLightboxItem,
  BlueprintWorkbenchSpec,
  FlattenedBlueprintNode,
} from './types'

export type BlueprintDrawerTabId = 'contract' | 'benchmarks' | 'siblings'

export interface FeatureMapTabProps {
  spec: BlueprintWorkbenchSpec
  searchQuery: string
  onSearchQueryChange: (next: string) => void
  statusFilter: BlueprintEffectiveGateStatus | 'all'
  onStatusFilterChange: (next: BlueprintEffectiveGateStatus | 'all') => void
  collapsedIds: ReadonlySet<string>
  onToggleCollapse: (nodeId: string) => void
  onCollapseToLevel2: (idsToCollapse: string[]) => void
  onExpandAll: () => void
  selectedNodeId: string | null
  onSelectNode: (nodeId: string | null) => void
  drawerTab: BlueprintDrawerTabId
  onDrawerTabChange: (tab: BlueprintDrawerTabId) => void
  onOpenLightbox: (item: BlueprintLightboxItem) => void
}

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: BlueprintEffectiveGateStatus | 'all'
  label: string
}> = [
  { value: 'all', label: '全部状态' },
  { value: 'closed', label: '已闭环' },
  { value: 'needs_evidence', label: '待补实证' },
  { value: 'in_progress', label: '进行中' },
  { value: 'planned', label: '规划中' },
  { value: 'blocked', label: '受阻' },
]

const ERA_LABELS: Record<BlueprintBenchmarkEra, string> = {
  gen1: '第一代 · 传统套件',
  gen2: '第二代 · 协作平台',
  gen3: '第三代 · 云原生标杆',
}

function statusTone(status: BlueprintEffectiveGateStatus): string {
  switch (status) {
    case 'closed':
      return 'closed'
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

export function FeatureMapTab({
  spec,
  searchQuery,
  onSearchQueryChange,
  statusFilter,
  onStatusFilterChange,
  collapsedIds,
  onToggleCollapse,
  onCollapseToLevel2,
  onExpandAll,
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
    () => filterBlueprintTree(spec.nodes, searchQuery, statusFilter),
    [spec.nodes, searchQuery, statusFilter],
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

  const selectedEntry = selectedNodeId ? (fullById.get(selectedNodeId) ?? null) : null
  const selectedGate = React.useMemo(
    () => (selectedEntry ? evaluateLeafGateStatus(selectedEntry.node) : null),
    [selectedEntry],
  )

  const siblingEntries = React.useMemo(() => {
    if (!selectedEntry) return []
    return selectedEntry.siblingIds
      .map(id => fullById.get(id))
      .filter((entry): entry is FlattenedBlueprintNode => Boolean(entry))
  }, [selectedEntry, fullById])

  const drawerOpen = Boolean(selectedEntry)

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
            data-compact={drawerOpen ? 'true' : 'false'}
          >
            <div className="sw-bp-tree-header" role="row">
              <div className="sw-bp-th" role="columnheader">功能地图结构</div>
              {!drawerOpen && <div className="sw-bp-th" role="columnheader">视图形态 / 契约</div>}
              {!drawerOpen && <div className="sw-bp-th" role="columnheader">页签</div>}
              <div className="sw-bp-th" role="columnheader">验收状态</div>
              {!drawerOpen && <div className="sw-bp-th" role="columnheader">三代标杆实证</div>}
            </div>

            {visibleRows.length === 0 ? (
              <div className="sw-bp-empty-note">当前筛选条件下无匹配功能节点。</div>
            ) : (
              visibleRows.map(entry => {
                const { node, depth, isLeaf } = entry
                const gate = evaluateLeafGateStatus(node)
                const isCollapsed = collapsedIds.has(node.id)
                const isSelected = selectedNodeId === node.id
                const tabs = node.tabs ?? []

                return (
                  <div
                    key={node.id}
                    role="row"
                    aria-level={depth + 1}
                    aria-expanded={!isLeaf ? !isCollapsed : undefined}
                    aria-selected={isSelected}
                    className="sw-bp-tree-row"
                    data-depth={depth}
                    data-leaf={isLeaf ? 'true' : 'false'}
                    data-selected={isSelected ? 'true' : 'false'}
                    onClick={() => {
                      onSelectNode(node.id)
                      onDrawerTabChange('contract')
                    }}
                  >
                    <div
                      className="sw-bp-td sw-bp-td-structure"
                      role="gridcell"
                      style={{ '--bp-depth': depth } as React.CSSProperties}
                    >
                      <span className="sw-bp-guides" aria-hidden="true">
                        {Array.from({ length: depth }).map((_, levelIdx) => (
                          <span
                            key={levelIdx}
                            className="sw-bp-guide-line"
                            style={{ '--bp-guide-index': levelIdx } as React.CSSProperties}
                          />
                        ))}
                      </span>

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
                        <span className="sw-bp-leaf-spacer" aria-hidden="true" />
                      )}

                      <span className="sw-bp-node-title-wrap">
                        <span className="sw-bp-node-title">{node.title}</span>
                        {node.summary && !drawerOpen && (
                          <span className="sw-bp-node-summary">{node.summary}</span>
                        )}
                      </span>
                    </div>

                    {!drawerOpen && (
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
                    )}

                    {!drawerOpen && (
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
                    )}

                    <div className="sw-bp-td sw-bp-td-status" role="gridcell">
                      {isLeaf ? (
                        <span className="sw-bp-pill" data-tone={statusTone(gate.effectiveStatus)}>
                          {formatGateStatusLabel(gate.effectiveStatus)}
                        </span>
                      ) : (
                        <span className="sw-bp-muted">
                          {formatLevelBadge(depth, false)}
                        </span>
                      )}
                    </div>

                    {!drawerOpen && (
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
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>
      </div>

      {selectedEntry && selectedGate && (
        <aside className="sw-bp-drawer" aria-label="功能详情抽屉" data-bp-drawer="true">
          <div className="sw-bp-drawer-head">
            <div className="sw-bp-drawer-meta">
              <span className="sw-bp-level-badge">
                {formatLevelBadge(selectedEntry.depth, selectedEntry.isLeaf)}
              </span>
              {selectedEntry.pathTitles.length > 1 && (
                <nav className="sw-bp-breadcrumb" aria-label="功能路径">
                  {selectedEntry.pathTitles.slice(0, -1).join(' / ')}
                </nav>
              )}
            </div>
            <button
              type="button"
              className="sw-bp-icon-btn"
              aria-label="关闭详情抽屉"
              onClick={() => onSelectNode(null)}
            >
              <X size={16} />
            </button>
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
                { id: 'benchmarks', label: '三代标杆实证' },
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

          <div className="sw-bp-drawer-body">
            {drawerTab === 'contract' && (
              <div className="sw-bp-drawer-section-stack" data-bp-drawer-panel="contract">
                <div
                  className="sw-bp-gate-banner"
                  data-tone={statusTone(selectedGate.effectiveStatus)}
                  data-bp-gate-status={selectedGate.effectiveStatus}
                >
                  <div className="sw-bp-gate-banner-title">
                    {selectedGate.effectiveStatus === 'closed'
                      ? '已闭环'
                      : selectedGate.effectiveStatus === 'needs_evidence'
                        ? '待补实证'
                        : formatGateStatusLabel(selectedGate.effectiveStatus)}
                  </div>
                  <div className="sw-bp-gate-banner-desc">
                    {selectedGate.effectiveStatus === 'closed' &&
                      '四段验收契约完整，且已附带可复核的真实实证材料。'}
                    {selectedGate.effectiveStatus === 'needs_evidence' && (
                      <>
                        {selectedGate.downgraded
                          ? '声明态为已完成，但未通过无实证降级核验：'
                          : '当前尚未满足闭环条件：'}
                        {!selectedGate.hasEvidence && '缺少真实实证材料；'}
                        {selectedGate.missingContractSections.length > 0 &&
                          `缺少契约段落（${selectedGate.missingContractSections.join('、')}）`}
                      </>
                    )}
                    {selectedGate.effectiveStatus !== 'closed' &&
                      selectedGate.effectiveStatus !== 'needs_evidence' &&
                      `当前状态为「${formatGateStatusLabel(selectedGate.effectiveStatus)}」，契约完成度 ${selectedGate.completedContractSections}/4。`}
                  </div>
                </div>

                <ContractSection
                  title="一、可观测行为子项"
                  items={selectedEntry.node.contract?.observableBehaviors}
                />
                <ContractSection
                  title="二、全部用户入口"
                  items={selectedEntry.node.contract?.userEntrypoints}
                />
                <ContractSection
                  title="三、前置条件与可执行验收步骤"
                  items={selectedEntry.node.contract?.preconditionsAndSteps}
                />
                <ContractSection
                  title="四、已知陷阱与防回归红线"
                  items={selectedEntry.node.contract?.knownPitfallsAndRedlines}
                />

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
                            <button
                              type="button"
                              className="sw-bp-thumb-btn"
                              onClick={() =>
                                onOpenLightbox({
                                  imageUrl: ev.imageUrl!,
                                  title: ev.title,
                                  caption: ev.summary,
                                  meta: ev.verifiedAt,
                                })
                              }
                            >
                              <img src={ev.imageUrl} alt={ev.title} className="sw-bp-thumb-img" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {drawerTab === 'benchmarks' && (
              <div className="sw-bp-drawer-section-stack" data-bp-drawer-panel="benchmarks">
                <div className="sw-bp-bench-summary">
                  <span>
                    云原生标杆 {selectedGate.gen3BenchmarkCount}/{BLUEPRINT_GEN3_BENCHMARK_TARGET}
                    {selectedGate.benchmarkMet ? '（完全达标）' : '（待补齐）'}
                  </span>
                  <span className="sw-bp-muted">共 {selectedGate.benchmarkCount} 条实证</span>
                </div>

                {(selectedEntry.node.benchmarks?.length ?? 0) === 0 ? (
                  <div className="sw-bp-empty-inline">暂未登记三代标杆实证。</div>
                ) : (
                  <div className="sw-bp-bench-list">
                    {selectedEntry.node.benchmarks!.map(bench => (
                      <article key={bench.id} className="sw-bp-bench-card">
                        <div className="sw-bp-evidence-head">
                          <strong>{bench.product}</strong>
                          <span className="sw-bp-chip">{ERA_LABELS[bench.era]}</span>
                        </div>
                        <p className="sw-bp-evidence-desc">{bench.summary}</p>
                        {bench.caption && <div className="sw-bp-evidence-meta">{bench.caption}</div>}
                        {bench.imageUrl && (
                          <button
                            type="button"
                            className="sw-bp-thumb-btn"
                            aria-label={`放大查看 ${bench.product} 标杆截图`}
                            onClick={() =>
                              onOpenLightbox({
                                imageUrl: bench.imageUrl!,
                                title: bench.product,
                                caption: bench.caption ?? bench.summary,
                                meta: ERA_LABELS[bench.era],
                              })
                            }
                          >
                            <img src={bench.imageUrl} alt={bench.product} className="sw-bp-thumb-img" />
                          </button>
                        )}
                      </article>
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
                  <ul className="sw-bp-sibling-list">
                    {siblingEntries.map(sibling => {
                      const sibGate = evaluateLeafGateStatus(sibling.node)
                      const isCurrent = sibling.node.id === selectedEntry.node.id
                      return (
                        <li key={sibling.node.id}>
                          <button
                            type="button"
                            className="sw-bp-sibling-item"
                            data-current={isCurrent ? 'true' : 'false'}
                            onClick={() => {
                              onSelectNode(sibling.node.id)
                              onDrawerTabChange('contract')
                            }}
                          >
                            <span className="sw-bp-sibling-title">{sibling.node.title}</span>
                            {sibling.isLeaf && (
                              <span
                                className="sw-bp-pill"
                                data-tone={statusTone(sibGate.effectiveStatus)}
                              >
                                {formatGateStatusLabel(sibGate.effectiveStatus)}
                              </span>
                            )}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  )
}

function ContractSection({ title, items }: { title: string; items?: readonly string[] }) {
  const validItems = (items ?? []).filter(item => item.trim().length > 0)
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
