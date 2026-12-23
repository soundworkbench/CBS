import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, CheckCircle2, Layers, RefreshCw } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  StatusPill,
  WorkbenchDataCard,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchLoading,
  WorkbenchStatCard,
  WorkbenchStatGrid,
} from '@soundworkbench/workbench-kit/patterns';
import {
  QMS_INSPECTION_STAGE_LABELS,
  QMS_TRUST_LEVEL_LABELS,
  type QmsInspectionAnalytics,
} from '../../shared/inspection';
import { qmsLineLabel } from '../../shared/runtimeSettings';
import { fetchQmsInspectionAnalytics } from '../api';
import { useQmsRuntimeSettings } from '../useQmsRuntimeSettings';
import { trustLevelTone } from '../components/DecisionProofBlock';

export interface DashboardAnalyticsPanelProps {
  readonly analyticsFetcher?: (signal?: AbortSignal) => Promise<QmsInspectionAnalytics>;
}

function formatPct(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1)}%`;
}

function clampPct(value: number | null): number {
  if (value === null || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function rateTone(rate: number | null): 'ok' | 'warn' | 'danger' | 'info' {
  if (rate === null) return 'info';
  if (rate >= 95) return 'ok';
  if (rate >= 85) return 'warn';
  return 'danger';
}

export function DashboardAnalyticsPanel({
  analyticsFetcher = fetchQmsInspectionAnalytics,
}: DashboardAnalyticsPanelProps) {
  const { productLines, inspectionRules: { minConfidenceLots } } = useQmsRuntimeSettings();
  const [data, setData] = useState<QmsInspectionAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await analyticsFetcher(signal);
        if (!signal?.aborted) setData(res);
      } catch (err) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err.message : '良率分析数据加载失败，请稍后重试');
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [analyticsFetcher],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  if (loading && !data) {
    return <WorkbenchLoading message="正在汇总 IQC/IPQC/OQC 良率与缺陷柏拉图…" />;
  }

  if (error && !data) {
    return <WorkbenchError message={error} retryLabel="重新加载" onRetry={() => void load()} />;
  }

  if (!data || data.total === 0) {
    return (
      <div className="qms-form-stack" data-testid="qms-dashboard-analytics-empty">
        <Alert variant="default" role="status">
          <AlertTitle>
            <span className="qms-inline-row">
              <span>可信度说明</span>
              <StatusPill tone="warn">{QMS_TRUST_LEVEL_LABELS.empirical_estimate}</StatusPill>
            </span>
          </AlertTitle>
          <AlertDescription>
            当前暂无真实检验批次数据（样本量不足 {minConfidenceLots} 批时仅作「经验参考或估算」提示）。请先在「检验检测」页登记来料、过程或出货检验记录，系统将自动聚合真实合格率与缺陷柏拉图。
          </AlertDescription>
        </Alert>
        <WorkbenchEmpty message="暂无真实检验数据，完成首批检验登记后即可查看 IQC/IPQC/OQC 良率、Top 缺陷柏拉图与各产线对比" />
      </div>
    );
  }

  const maxParetoQty = Math.max(1, ...data.pareto.map((item) => item.defectQty));

  return (
    <div className="qms-form-stack" data-testid="qms-dashboard-analytics">
      <div className="qms-inline-row" style={{ justifyContent: 'space-between' }}>
        <div className="qms-inline-row">
          <StatusPill tone={trustLevelTone(data.trustLevel)}>
            {QMS_TRUST_LEVEL_LABELS[data.trustLevel]}
          </StatusPill>
          <span className="qms-muted-text">
            {data.trustLevel === 'empirical_estimate'
              ? `当前样本批次少于 ${minConfidenceLots} 批，统计结果标注为「经验参考或估算」`
              : '全部指标基于真实检验台账实时计算，零模拟数据'}
          </span>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>
          <RefreshCw size={14} aria-hidden />
          刷新分析
        </Button>
      </div>

      <WorkbenchStatGrid>
        <WorkbenchStatCard
          label="累计检验批次"
          value={data.total}
          icon={Layers}
          description={`合格 ${data.passed} 批`}
        />
        <WorkbenchStatCard
          label="综合批次合格率"
          value={formatPct(data.passRatePct)}
          icon={CheckCircle2}
          description="基于全部已完成检验批次"
        />
        <WorkbenchStatCard
          label="累计抽检良率"
          value={formatPct(data.yieldPct)}
          icon={BarChart3}
          description={`抽检 ${data.sampleQty} 件 / 不良 ${data.defectQty} 件`}
        />
      </WorkbenchStatGrid>

      <div className="qms-dashboard-grid">
        <WorkbenchDataCard
          title="IQC / IPQC / OQC 批次合格率"
          footerSummary={
            <div className="qms-skeleton-meta">
              <span>按检验阶段统计真实批次合格率与抽检良率</span>
            </div>
          }
        >
          <div className="qms-bar-list" data-testid="qms-analytics-stages">
            {data.byStage.map((item) => (
              <div key={item.stage} className="qms-bar-row">
                <div className="qms-bar-header">
                  <span>{QMS_INSPECTION_STAGE_LABELS[item.stage]}</span>
                  <span className="qms-code-mono">
                    {formatPct(item.passRatePct)}（{item.passed}/{item.total} 批）
                  </span>
                </div>
                <div className="qms-bar-track" aria-hidden>
                  <div
                    className="qms-bar-fill"
                    data-tone={rateTone(item.passRatePct)}
                    style={{ width: `${clampPct(item.passRatePct)}%` }}
                  />
                </div>
                <div className="qms-muted-text">
                  抽检 {item.sampleQty} 件 · 不良 {item.defectQty} 件 · {QMS_TRUST_LEVEL_LABELS[item.trustLevel]}
                </div>
              </div>
            ))}
          </div>
        </WorkbenchDataCard>

        <WorkbenchDataCard
          title="Top 缺陷柏拉图"
          footerSummary={
            <div className="qms-skeleton-meta">
              <span>按不良数量降序排列并标注累计占比</span>
            </div>
          }
        >
          {data.pareto.length > 0 ? (
            <div className="qms-bar-list" data-testid="qms-analytics-pareto">
              {data.pareto.map((row) => (
                <div key={row.defectCategory} className="qms-bar-row">
                  <div className="qms-bar-header">
                    <span>{row.defectCategory}</span>
                    <span className="qms-code-mono">
                      {row.defectQty} 件 · 累计 {formatPct(row.cumulativePct)}
                    </span>
                  </div>
                  <div className="qms-bar-track" aria-hidden>
                    <div
                      className="qms-bar-fill"
                      data-tone="danger"
                      style={{ width: `${Math.round((row.defectQty / maxParetoQty) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <WorkbenchEmpty message="当前所有检验批次均为零不良，暂无缺陷柏拉图分布" />
          )}
        </WorkbenchDataCard>
      </div>

      <WorkbenchDataCard
        title="各产线质量对比"
        footerSummary={
          <div className="qms-skeleton-meta">
            <span>覆盖当前启用产线及仍有检验记录的历史产线</span>
          </div>
        }
      >
        <div className="qms-bar-list" data-testid="qms-analytics-product-lines">
          {data.byProductLine.map((line) => (
            <div key={line.productLine} className="qms-bar-row">
              <div className="qms-bar-header">
                <span>{qmsLineLabel(productLines, line.productLine)}</span>
                <span className="qms-code-mono">
                  批次合格率 {formatPct(line.passRatePct)} · 良率 {formatPct(line.yieldPct)}（{line.passed}/{line.total} 批）
                </span>
              </div>
              <div className="qms-bar-track" aria-hidden>
                <div
                  className="qms-bar-fill"
                  data-tone={rateTone(line.passRatePct)}
                  style={{ width: `${clampPct(line.passRatePct)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </WorkbenchDataCard>
    </div>
  );
}

export default DashboardAnalyticsPanel;
