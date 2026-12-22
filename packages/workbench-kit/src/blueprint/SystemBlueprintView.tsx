import * as React from 'react'
import { X } from 'lucide-react'
import { cn } from '../utils'
import { ArchitectureTab } from './ArchitectureTab'
import { BlueprintImage } from './BlueprintImage'
import { FeatureMapTab, type BlueprintDrawerTabId } from './FeatureMapTab'
import { isSafeExternalHttpsUrl, summarizeBlueprintMetrics } from './gate'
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
  const [collapsedIds, setCollapsedIds] = React.useState<ReadonlySet<string>>(() => new Set())
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(null)
  const [drawerTab, setDrawerTab] = React.useState<BlueprintDrawerTabId>('contract')
  const [lightbox, setLightbox] = React.useState<BlueprintLightboxItem | null>(null)

  // Reset interactive drawer, filter, topology selection and lightbox whenever spec switches.
  React.useEffect(() => {
    setSelectedDomainId(null)
    setSearchQuery('')
    setStatusFilter('all')
    setCollapsedIds(new Set())
    setSelectedNodeId(null)
    setDrawerTab('contract')
    setLightbox(null)
  }, [spec])

  React.useEffect(() => {
    if (!lightbox) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // 标记已处理，避免同一次 Esc 继续关闭下层抽屉。
      event.preventDefault()
      setLightbox(null)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [lightbox])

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

  const handleToggleCollapse = React.useCallback((nodeId: string) => {
    setCollapsedIds(prev => {
      const next = new Set(prev)
      if (next.has(nodeId)) next.delete(nodeId)
      else next.add(nodeId)
      return next
    })
  }, [])

  const handleCollapseToLevel2 = React.useCallback((idsToCollapse: string[]) => {
    setCollapsedIds(new Set(idsToCollapse))
  }, [])

  const handleCollapseToLevel3 = React.useCallback((idsToCollapse: string[]) => {
    setCollapsedIds(new Set(idsToCollapse))
  }, [])

  const handleExpandAll = React.useCallback(() => {
    setCollapsedIds(new Set())
  }, [])

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const nextIdx = (idx + delta + TOP_TABS.length) % TOP_TABS.length
    const nextTab = TOP_TABS[nextIdx]
    if (nextTab) handleSelectTab(nextTab.id)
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

      <div className="sw-bp-tabs" role="tablist" aria-label="系统蓝图视图">
        {TOP_TABS.map((tab, idx) => {
          const active = currentTab === tab.id
          return (
            <button
              key={tab.id}
              id={`${baseId}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`${baseId}-panel-${tab.id}`}
              tabIndex={active ? 0 : -1}
              className="sw-bp-tab"
              onClick={() => handleSelectTab(tab.id)}
              onKeyDown={event => handleTabKeyDown(event, idx)}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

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
            collapsedIds={collapsedIds}
            onToggleCollapse={handleToggleCollapse}
            onCollapseToLevel2={handleCollapseToLevel2}
            onCollapseToLevel3={handleCollapseToLevel3}
            onExpandAll={handleExpandAll}
            selectedNodeId={selectedNodeId}
            onSelectNode={setSelectedNodeId}
            drawerTab={drawerTab}
            onDrawerTabChange={setDrawerTab}
            onOpenLightbox={setLightbox}
            lightboxOpen={lightbox !== null}
          />
        )}

        {currentTab === 'architecture' && (
          <ArchitectureTab architecture={spec.architecture} />
        )}
      </div>

      {lightbox && (() => {
        const safeExternalUrl = isSafeExternalHttpsUrl(lightbox.externalUrl)
          ? lightbox.externalUrl!.trim()
          : undefined
        const sourceTimeText = [lightbox.sourceLabel?.trim(), lightbox.timestamp?.trim()]
          .filter(Boolean)
          .join(' · ')

        return (
          <div
            className="sw-bp-lightbox-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`图片预览：${lightbox.title}`}
            data-bp-lightbox="true"
            onClick={() => setLightbox(null)}
          >
            <div className="sw-bp-lightbox-dialog" onClick={event => event.stopPropagation()}>
              <div className="sw-bp-lightbox-head">
                <div className="sw-bp-lightbox-head-main">
                  <div className="sw-bp-lightbox-title">{lightbox.title}</div>
                  {(lightbox.meta || sourceTimeText) && (
                    <div className="sw-bp-lightbox-meta-row">
                      {lightbox.meta && <span className="sw-bp-lightbox-meta">{lightbox.meta}</span>}
                      {sourceTimeText && (
                        <span className="sw-bp-bench-source-badge" data-bp-lightbox-source="true">
                          {sourceTimeText}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  className="sw-bp-icon-btn"
                  aria-label="关闭预览"
                  onClick={() => setLightbox(null)}
                >
                  <X size={16} />
                </button>
              </div>
              <div className="sw-bp-lightbox-body">
                <BlueprintImage src={lightbox.imageUrl} alt={lightbox.title} className="sw-bp-lightbox-img" />
              </div>
              {(lightbox.caption || safeExternalUrl) && (
                <div className="sw-bp-lightbox-footer" data-bp-lightbox-footer="true">
                  {lightbox.caption ? (
                    <div className="sw-bp-lightbox-caption">{lightbox.caption}</div>
                  ) : (
                    <span />
                  )}
                  {safeExternalUrl && (
                    <a
                      href={safeExternalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="sw-bp-bench-ext-link"
                      data-bp-lightbox-external-link="true"
                    >
                      原视频 ↗
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        )
      })()}
    </div>
  )
}
