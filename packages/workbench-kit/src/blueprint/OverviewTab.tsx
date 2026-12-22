import * as React from 'react'
import {
  BLUEPRINT_GEN3_BENCHMARK_TARGET,
  evaluateLeafGateStatus,
  flattenBlueprintTree,
  formatVerificationStatusLabel,
} from './gate'
import type {
  BlueprintDomainNode,
  BlueprintDomainRelation,
  BlueprintGateEvaluationOptions,
  BlueprintMetricsSummary,
  BlueprintVerificationStatus,
  BlueprintWorkbenchSpec,
} from './types'

export interface OverviewTabProps {
  spec: BlueprintWorkbenchSpec
  metrics: BlueprintMetricsSummary
  gateOptions?: BlueprintGateEvaluationOptions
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
  gateOptions,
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

  const verificationCounts = React.useMemo(() => {
    const counts: Record<BlueprintVerificationStatus, number> = {
      invariant_proven: 0,
      closed: 0,
      unit_only: 0,
      stale: 0,
      needs_evidence: 0,
      in_progress: 0,
      planned: 0,
      blocked: 0,
    }
    const leaves = flattenBlueprintTree(spec.nodes).filter(item => item.isLeaf)
    for (const item of leaves) {
      const gate = evaluateLeafGateStatus(item.node, gateOptions)
      counts[gate.verificationStatus] += 1
    }
    return counts
  }, [spec.nodes, gateOptions])

  const segments = React.useMemo(() => {
    const base: Array<{
      key: BlueprintVerificationStatus
      label: string
      count: number
      tone: string
      alwaysShow?: boolean
    }> = [
      {
        key: 'invariant_proven',
        label: formatVerificationStatusLabel('invariant_proven'),
        count: verificationCounts.invariant_proven,
        tone: 'closed',
      },
      {
        key: 'closed',
        label: formatVerificationStatusLabel('closed'),
        count: verificationCounts.closed,
        tone: 'closed',
        alwaysShow: true,
      },
      {
        key: 'unit_only',
        label: formatVerificationStatusLabel('unit_only'),
        count: verificationCounts.unit_only,
        tone: 'unit',
        alwaysShow: true,
      },
      {
        key: 'stale',
        label: formatVerificationStatusLabel('stale'),
        count: verificationCounts.stale,
        tone: 'stale',
      },
      {
        key: 'needs_evidence',
        label: formatVerificationStatusLabel('needs_evidence'),
        count: verificationCounts.needs_evidence,
        tone: 'warning',
        alwaysShow: true,
      },
      {
        key: 'in_progress',
        label: formatVerificationStatusLabel('in_progress'),
        count: verificationCounts.in_progress,
        tone: 'progress',
        alwaysShow: true,
      },
      {
        key: 'planned',
        label: formatVerificationStatusLabel('planned'),
        count: verificationCounts.planned,
        tone: 'planned',
        alwaysShow: true,
      },
      {
        key: 'blocked',
        label: formatVerificationStatusLabel('blocked'),
        count: verificationCounts.blocked,
        tone: 'blocked',
        alwaysShow: true,
      },
    ]
    return base.filter(seg => seg.alwaysShow || seg.count > 0)
  }, [verificationCounts])

  return (
    <div className="sw-bp-overview" data-bp-panel="overview">
      <section className="sw-bp-kpi-grid" aria-label="核心验收指标">
        <article className="sw-bp-kpi-card">
          <div className="sw-bp-kpi-label">已完成并有验证材料</div>
          <div className="sw-bp-kpi-value">
            <span>{metrics.closedWithEvidence}</span>
            <span className="sw-bp-kpi-total">/ {metrics.totalLeaves}</span>
            <span className="sw-bp-kpi-pct">{pct(metrics.closedWithEvidence, metrics.totalLeaves)}%</span>
          </div>
          <p className="sw-bp-kpi-note">
            验收说明完整，且附有验证材料
          </p>
        </article>

        <article className="sw-bp-kpi-card">
          <div className="sw-bp-kpi-label">验收说明完整</div>
          <div className="sw-bp-kpi-value">
            <span>{metrics.completeContractCount}</span>
            <span className="sw-bp-kpi-total">/ {metrics.totalLeaves}</span>
            <span className="sw-bp-kpi-pct">{pct(metrics.completeContractCount, metrics.totalLeaves)}%</span>
          </div>
          <p className="sw-bp-kpi-note">
            四项内容都已填写：结果、入口、步骤和注意事项
          </p>
        </article>

        <article className="sw-bp-kpi-card">
          <div className="sw-bp-kpi-label">参考标杆达标</div>
          <div className="sw-bp-kpi-value">
            <span>{metrics.benchmarkFullyMetCount}</span>
            <span className="sw-bp-kpi-total">/ {metrics.totalLeaves}</span>
            <span className="sw-bp-kpi-pct">{pct(metrics.benchmarkFullyMetCount, metrics.totalLeaves)}%</span>
          </div>
          <p className="sw-bp-kpi-note">
            至少参考 {BLUEPRINT_GEN3_BENCHMARK_TARGET} 个云原生产品（已有标杆 {metrics.benchmarkCoveredCount} / {metrics.totalLeaves}） · 有截图 {metrics.benchmarkScreenshotCoveredCount} / {metrics.totalLeaves}
          </p>
        </article>

        <article className="sw-bp-kpi-card">
          <div className="sw-bp-kpi-label">界面形式符合规范</div>
          <div className="sw-bp-kpi-value">
            <span>{metrics.viewAndTabsCompliantCount}</span>
            <span className="sw-bp-kpi-total">/ {metrics.totalLeaves}</span>
            <span className="sw-bp-kpi-pct">{pct(metrics.viewAndTabsCompliantCount, metrics.totalLeaves)}%</span>
          </div>
          <p className="sw-bp-kpi-note">
            已说明界面形式，页签不超过 4 个，每个不超过 5 个汉字
          </p>
        </article>
      </section>

      <section className="sw-bp-card" aria-label="验收进度">
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">验收进度</h2>
            <p className="sw-bp-card-desc">
              按每项功能统计。缺少验证材料或验收说明不完整的，不算完成。
            </p>
          </div>
          <div className="sw-bp-card-head-badges">
            {metrics.staleCount > 0 && (
              <span className="sw-bp-pill" data-tone="stale">
                需重新验证 {metrics.staleCount} 项
              </span>
            )}
            {metrics.downgradedCount > 0 && (
              <span className="sw-bp-pill" data-tone="warning">
                标记完成但未达标 {metrics.downgradedCount} 项
              </span>
            )}
          </div>
        </div>

        <div className="sw-bp-progress-track" role="img" aria-label="验收进度条">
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

      <section className="sw-bp-card" aria-label="业务域关系">
        <div className="sw-bp-card-head">
          <div>
            <h2 className="sw-bp-card-title">业务域关系</h2>
            <p className="sw-bp-card-desc">
              点击业务域查看它的直接上下游，再点一次取消。
            </p>
          </div>
          {selectedDomainId && (
            <button
              type="button"
              className="sw-bp-btn-subtle"
              onClick={() => onSelectDomain(null)}
            >
              取消选中
            </button>
          )}
        </div>

        {domainNodes.length === 0 ? (
          <div className="sw-bp-empty-note">暂无业务域。</div>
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
                      <span className="sw-bp-rel-tag" data-rel="selected">当前选中</span>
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
              <div className="sw-bp-topology-col-title">直接上游</div>
              {upstreamRelations.length === 0 ? (
                <div className="sw-bp-empty-inline">无直接上游</div>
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
              <div className="sw-bp-topology-col-title">直接下游</div>
              {downstreamRelations.length === 0 ? (
                <div className="sw-bp-empty-inline">无直接下游</div>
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
