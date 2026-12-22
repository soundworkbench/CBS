import * as React from 'react'
import { cn } from '../utils'
import { ArchitectureLightbox } from './ArchitectureDiagram'
import { ArchitectureTab } from './ArchitectureTab'
import { BlueprintLightbox } from './BlueprintLightbox'
import { BlueprintTabs } from './BlueprintTabs'
import { FeatureMapTab, type BlueprintDrawerTabId } from './FeatureMapTab'
import { flattenBlueprintTree, summarizeBlueprintMetrics } from './gate'
import { OverviewTab } from './OverviewTab'
import type {
  BlueprintGateEvaluationOptions,
  BlueprintLightboxItem,
  BlueprintTabId,
  BlueprintVerificationStatus,
  SystemBlueprintViewProps,
} from './types'

const TOP_TABS: ReadonlyArray<{ id: BlueprintTabId; label: string }> = [
  { id: 'overview', label: '业务全景' },
  { id: 'map', label: '功能地图' },
  { id: 'architecture', label: '系统架构' },
]

const NONE: ReadonlySet<string> = new Set()

export function SystemBlueprintView({
  spec,
  defaultTab = 'overview',
  activeTab: controlledTab,
  onTabChange,
  className,
}: SystemBlueprintViewProps) {
  const baseId = React.useId()
  const [internalTab, setInternalTab] = React.useState<BlueprintTabId>(defaultTab)
  const currentTab = controlledTab ?? internalTab

  const [selectedDomainId, setSelectedDomainId] = React.useState<string | null>(null)
  const [searchQuery, setSearchQuery] = React.useState('')
  const [statusFilter, setStatusFilter] = React.useState<BlueprintVerificationStatus | 'all'>('all')
  const [collapsedIds, setCollapsedIds] = React.useState<ReadonlySet<string>>(NONE)
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(null)
  const [drawerTab, setDrawerTab] = React.useState<BlueprintDrawerTabId>('contract')
  const [lightbox, setLightbox] = React.useState<BlueprintLightboxItem | null>(null)
  const [diagramOpen, setDiagramOpen] = React.useState(false)

  // Rows collapsed while a filter is on belong to that filter alone. A new filter starts fully
  // expanded so that every match shows, and clearing it brings back the user's own layout.
  const filterKey = searchQuery.trim() || statusFilter !== 'all' ? JSON.stringify([searchQuery.trim(), statusFilter]) : ''
  const [filterCollapse, setFilterCollapse] = React.useState({ key: '', ids: NONE })
  const activeCollapsedIds = !filterKey ? collapsedIds : filterCollapse.key === filterKey ? filterCollapse.ids : NONE

  const handleCollapse = (ids: ReadonlySet<string>) => {
    if (filterKey) setFilterCollapse({ key: filterKey, ids })
    else setCollapsedIds(ids)
  }

  // Another blueprint starts clean. A refresh of the same one keeps the user's place.
  React.useEffect(() => {
    setSelectedDomainId(null)
    setSearchQuery('')
    setStatusFilter('all')
    setCollapsedIds(NONE)
    setFilterCollapse({ key: '', ids: NONE })
    setSelectedNodeId(null)
    setDrawerTab('contract')
    setLightbox(null)
    setDiagramOpen(false)
  }, [spec.id])

  // A refresh may drop nodes. Forget those ids, or the drawer would reopen if they came back.
  React.useEffect(() => {
    const nodeIds = new Set(flattenBlueprintTree(spec.nodes).map(item => item.node.id))
    const domainIds = spec.domainNodes?.length ? new Set(spec.domainNodes.map(domain => domain.id)) : nodeIds
    setSelectedNodeId(id => (id && nodeIds.has(id) ? id : null))
    setSelectedDomainId(id => (id && domainIds.has(id) ? id : null))
    setCollapsedIds(ids => ([...ids].every(id => nodeIds.has(id)) ? ids : new Set([...ids].filter(id => nodeIds.has(id)))))
  }, [spec.nodes, spec.domainNodes])

  const gateOptions = React.useMemo<BlueprintGateEvaluationOptions>(
    () => ({ strictPstackGate: spec.gatePolicy === 'pstack-v2' }),
    [spec.gatePolicy],
  )

  const metrics = React.useMemo(
    () => summarizeBlueprintMetrics(spec.nodes, gateOptions),
    [spec.nodes, gateOptions],
  )

  const handleSelectTab = (next: BlueprintTabId) => {
    if (controlledTab === undefined) setInternalTab(next)
    onTabChange?.(next)
  }

  return (
    <div className={cn('sw-bp-root', className)} data-bp-spec-id={spec.id}>
      <header className="sw-bp-header">
        <div className="sw-bp-header-main">
          <h1 className="sw-bp-title">{spec.title}</h1>
          {spec.subtitle && <p className="sw-bp-subtitle">{spec.subtitle}</p>}
        </div>
        {spec.updatedAt && (
          <div className="sw-bp-updated">更新于 {spec.updatedAt}</div>
        )}
      </header>

      <BlueprintTabs
        idBase={baseId}
        label="系统蓝图视图"
        items={TOP_TABS}
        value={currentTab}
        onChange={handleSelectTab}
        className="sw-bp-tabs"
        tabClassName="sw-bp-tab"
      />

      <div
        id={`${baseId}-panel-${currentTab}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${currentTab}`}
        className="sw-bp-panel"
      >
        {currentTab === 'overview' && (
          <OverviewTab
            spec={spec}
            metrics={metrics}
            gateOptions={gateOptions}
            selectedDomainId={selectedDomainId}
            onSelectDomain={setSelectedDomainId}
          />
        )}

        {currentTab === 'map' && (
          <FeatureMapTab
            spec={spec}
            gateOptions={gateOptions}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            collapsedIds={activeCollapsedIds}
            onCollapsedIdsChange={handleCollapse}
            selectedNodeId={selectedNodeId}
            onSelectNode={setSelectedNodeId}
            drawerTab={drawerTab}
            onDrawerTabChange={setDrawerTab}
            onOpenLightbox={setLightbox}
          />
        )}

        {currentTab === 'architecture' && (
          <ArchitectureTab
            key={spec.id}
            title={spec.title}
            architecture={spec.architecture}
            onExpandDiagram={() => setDiagramOpen(true)}
          />
        )}
      </div>

      <BlueprintLightbox item={lightbox} onClose={() => setLightbox(null)} />
      <ArchitectureLightbox
        key={spec.id}
        open={diagramOpen}
        title={spec.title}
        architecture={spec.architecture}
        onClose={() => setDiagramOpen(false)}
      />
    </div>
  )
}
