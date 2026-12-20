import * as React from 'react'
import { BLUEPRINT_GEN3_BENCHMARK_TARGET } from './gate'
import type {
  BlueprintDomainNode,
  BlueprintDomainRelation,
  BlueprintMetricsSummary,
  BlueprintWorkbenchSpec,
} from './types'

export interface OverviewTabProps {
  spec: BlueprintWorkbenchSpec
  metrics: BlueprintMetricsSummary
  selectedDomainId: string | null
  onSelectDomain: (domainId: string | null) => void
}

function pct(part: number, total: number): number {
  if (total <= 0) return 0
  return Math.round((part / total) * 100)
}

export function OverviewTab({
  spec,
  metrics,
  selectedDomainId,
  onSelectDomain,
}: OverviewTabProps) {
  const domainNodes: BlueprintDomainNode[] = React.useMemo(() => {
    if (spec.domainNodes && spec.domainNodes.length > 0) return spec.domainNodes
    return spec.nodes.map(node => ({
      id: node.id,
      title: node.title,
      subtitle: node.summary,
    }))
  }, [spec.domainNodes, spec.nodes])

  const domainRelations: BlueprintDomainRelation[] = spec.domainRelations ?? []

  const domainMap = React.useMemo(() => {
    const map = new Map<string, BlueprintDomainNode>()
    for (const node of domainNodes) map.set(node.id, node)
    return map
  }, [domainNodes])

  const upstreamRelations = React.useMemo(
    () => (selectedDomainId ? domainRelations.filter(rel => rel.to === selectedDomainId) : []),
    [domainRelations, selectedDomainId],
  )
  const downstreamRelations = React.useMemo(
    () => (selectedDomainId ? domainRelations.filter(rel => rel.from === selectedDomainId) : []),
    [domainRelations, selectedDomainId],
  )

  const upstreamIds = React.useMemo(
    () => new Set(upstreamRelations.map(rel => rel.from)),
    [upstreamRelations],
  )
  const downstreamIds = React.useMemo(
    () => new Set(downstreamRelations.map(rel => rel.to)),
    [downstreamRelations],
  )

  const segments = [
    {
      key: 'closed',
      label: '已闭环（含实证）',
      count: metrics.closedWithEvidence,
      tone: 'closed',
    },
    {
      key: 'needs_evidence',
      label: '待补实证',
      count: metrics.needsEvidence,
      tone: 'warning',
    },
    {
      key: 'in_progress',
      label: '进行中',
      count: metrics.inProgress,
      tone: 'progress',
    },
    {
      key: 'planned',
      label: '规划中',
      count: metrics.planned,
      tone: 'planned',
    },
    {
      key: 'blocked',
      label: '受阻',
      count: metrics.blocked,
      tone: 'blocked',
    },
  ]

  return (
    <div className="sw-bp-overview" data-bp-panel="overview">
      <section className="sw-bp-kpi-grid" aria-label="核心验收指标">
        <article className="sw-bp-kpi-card">
          <div className="sw-bp-kpi-label">已闭环含实证</div>
          <div className="sw-bp-kpi-value">
            <span>{metrics.closedWithEvidence}</span>
            <span className="sw-bp-kpi-total">/ {metrics.totalLeaves}</span>
            <span className="sw-bp-kpi-pct">{pct(metrics.closedWithEvidence, metrics.totalLeaves)}%</span>
          </div>
          <p className="sw-bp-kpi-note">
            同时满足四段验收契约与真实实证材料；未达标自动降级为待补实证
          </p>
        </article>

        <article className="sw-bp-kpi-card">
          <div className="sw-bp-kpi-label">已建四段契约</div>
          <div className="sw-bp-kpi-value">
            <span>{metrics.completeContractCount}</span>
            <span className="sw-bp-kpi-total">/ {metrics.totalLeaves}</span>
            <span className="sw-bp-kpi-pct">{pct(metrics.completeContractCount, metrics.totalLeaves)}%</span>
          </div>
          <p className="sw-bp-kpi-note">
            覆盖行为子项、全部入口、可执行步骤与防回归红线
          </p>
        </article>

        <article className="sw-bp-kpi-card">
          <div className="sw-bp-kpi-label">三代标杆覆盖</div>
          <div className="sw-bp-kpi-value">
            <span>{metrics.benchmarkFullyMetCount}</span>
            <span className="sw-bp-kpi-total">/ {metrics.totalLeaves}</span>
            <span className="sw-bp-kpi-pct">{pct(metrics.benchmarkFullyMetCount, metrics.totalLeaves)}%</span>
          </div>
          <p className="sw-bp-kpi-note">
            {`>=${BLUEPRINT_GEN3_BENCHMARK_TARGET}`} 个云原生标杆为完全达标（已覆盖 {metrics.benchmarkCoveredCount} / {metrics.totalLeaves}）
          </p>
        </article>

        <article className="sw-bp-kpi-card">
          <div className="sw-bp-kpi-label">视图与页签合规</div>
          <div className="sw-bp-kpi-value">
            <span>{metrics.viewAndTabsCompliantCount}</span>
            <span className="sw-bp-kpi-total">/ {metrics.totalLeaves}</span>
            <span className="sw-bp-kpi-pct">{pct(metrics.viewAndTabsCompliantCount, metrics.totalLeaves)}%</span>
          </div>
          <p className="sw-bp-kpi-note">
            已声明视图形态，且页签数量不超过 4 枚、单枚不超过 5 汉字
          </p>
        </article>
      </section>

      <section className="sw-bp-card" aria-label="诚实验收分布">
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">诚实验收分布</h2>
            <p className="sw-bp-card-desc">
              按原子功能实时执行验收核验，缺实证或契约不完整时自动降级，不虚报完成率。
            </p>
          </div>
          {metrics.downgradedCount > 0 && (
            <span className="sw-bp-pill" data-tone="warning">
              实证降级 {metrics.downgradedCount} 项
            </span>
          )}
        </div>

        <div className="sw-bp-progress-track" role="img" aria-label="诚实验收分布进度条">
          {metrics.totalLeaves > 0 ? (
            segments.map(seg => {
              if (seg.count <= 0) return null
              const width = (seg.count / metrics.totalLeaves) * 100
              return (
                <div
                  key={seg.key}
                  className="sw-bp-progress-seg"
                  data-tone={seg.tone}
                  style={{ width: `${width}%` }}
                  title={`${seg.label}: ${seg.count}`}
                />
              )
            })
          ) : (
            <div className="sw-bp-progress-empty" />
          )}
        </div>

        <div className="sw-bp-legend">
          {segments.map(seg => (
            <div key={seg.key} className="sw-bp-legend-item">
              <span className="sw-bp-legend-swatch" data-tone={seg.tone} aria-hidden="true" />
              <span className="sw-bp-legend-name">{seg.label}</span>
              <span className="sw-bp-legend-count">
                {seg.count}（{pct(seg.count, metrics.totalLeaves)}%）
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="sw-bp-card" aria-label="业务域关联拓扑">
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">业务域关联拓扑</h2>
            <p className="sw-bp-card-desc">
              默认保持零背景连线；点击任意业务域高亮其直接上下游，再次点击还原。
            </p>
          </div>
          {selectedDomainId && (
            <button
              type="button"
              className="sw-bp-btn-subtle"
              onClick={() => onSelectDomain(null)}
            >
              还原默认视图
            </button>
          )}
        </div>

        {domainNodes.length === 0 ? (
          <div className="sw-bp-empty-note">当前蓝图暂未配置业务域节点。</div>
        ) : (
          <div className="sw-bp-topology-grid" data-has-selection={selectedDomainId ? 'true' : 'false'}>
            {domainNodes.map(domain => {
              const isSelected = selectedDomainId === domain.id
              const isUpstream = upstreamIds.has(domain.id)
              const isDownstream = downstreamIds.has(domain.id)
              const relationState = isSelected
                ? 'selected'
                : isUpstream && isDownstream
                  ? 'bidirectional'
                  : isUpstream
                    ? 'upstream'
                    : isDownstream
                      ? 'downstream'
                      : selectedDomainId
                        ? 'dimmed'
                        : 'idle'

              return (
                <button
                  key={domain.id}
                  type="button"
                  className="sw-bp-domain-node"
                  data-relation={relationState}
                  aria-pressed={isSelected}
                  onClick={() => onSelectDomain(isSelected ? null : domain.id)}
                >
                  <div className="sw-bp-domain-top">
                    <span className="sw-bp-domain-title">{domain.title}</span>
                    {relationState === 'selected' && (
                      <span className="sw-bp-rel-tag" data-rel="selected">当前焦点</span>
                    )}
                    {relationState === 'upstream' && (
                      <span className="sw-bp-rel-tag" data-rel="upstream">直接上游</span>
                    )}
                    {relationState === 'downstream' && (
                      <span className="sw-bp-rel-tag" data-rel="downstream">直接下游</span>
                    )}
                    {relationState === 'bidirectional' && (
                      <span className="sw-bp-rel-tag" data-rel="bidirectional">双向关联</span>
                    )}
                  </div>
                  {domain.subtitle && <div className="sw-bp-domain-sub">{domain.subtitle}</div>}
                </button>
              )
            })}
          </div>
        )}

        {selectedDomainId && (
          <div className="sw-bp-topology-detail" data-bp-topology-detail="true">
            <div className="sw-bp-topology-col">
              <div className="sw-bp-topology-col-title">直接上游输入</div>
              {upstreamRelations.length === 0 ? (
                <div className="sw-bp-empty-inline">无直接上游依赖</div>
              ) : (
                <ul className="sw-bp-rel-list">
                  {upstreamRelations.map((rel, idx) => (
                    <li key={`${rel.from}-${rel.to}-${idx}`}>
                      <strong>{domainMap.get(rel.from)?.title ?? rel.from}</strong>
                      {rel.label && <span className="sw-bp-rel-label">{rel.label}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="sw-bp-topology-col">
              <div className="sw-bp-topology-col-title">直接下游输出</div>
              {downstreamRelations.length === 0 ? (
                <div className="sw-bp-empty-inline">无直接下游输出</div>
              ) : (
                <ul className="sw-bp-rel-list">
                  {downstreamRelations.map((rel, idx) => (
                    <li key={`${rel.from}-${rel.to}-${idx}`}>
                      <strong>{domainMap.get(rel.to)?.title ?? rel.to}</strong>
                      {rel.label && <span className="sw-bp-rel-label">{rel.label}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
