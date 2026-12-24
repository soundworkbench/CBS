import React from 'react';
import { Button, WorkbenchError, WorkbenchLoading } from '@soundworkbench/workbench-kit/patterns';
import { LEAD_GRADES, LEAD_STAGES, type LeadGrade, type LeadStatus } from '../../shared/lead-domain';
import type { LeadAnalyticsResponse } from '../api';
import type { LeadChannels } from '../../shared/lead-channels';
import { resolveScopeLabel } from '../lead-helpers';

export interface DrilldownFilters {
  status?: LeadStatus;
  grade?: LeadGrade;
  source?: string;
  overdue?: boolean;
}

export interface LeadInsightsPanelProps {
  channels?: LeadChannels;
  analytics: LeadAnalyticsResponse | null;
  loading: boolean;
  error: string | null;
  activeFilters: DrilldownFilters;
  onRetry(): void;
  onDrilldown(patch: DrilldownFilters): void;
  onResetDrilldown(): void;
  onClose(): void;
}

export function LeadInsightsPanel({
  channels,
  analytics,
  loading,
  error,
  activeFilters,
  onRetry,
  onDrilldown,
  onResetDrilldown,
  onClose,
}: LeadInsightsPanelProps) {
  const hasActiveDrilldown = Boolean(
    activeFilters.status || activeFilters.grade || activeFilters.source || activeFilters.overdue,
  );

  return (
    <section className="sw-crm-insights" aria-label="管理与市场洞察面板" data-slot="lead-insights-panel">
      <div className="sw-crm-insights-head">
        <h2 className="sw-crm-insights-title">线索洞察</h2>
        <div className="sw-crm-create-modes">
          {hasActiveDrilldown && (
            <Button size="sm" variant="ghost" onClick={onResetDrilldown}>
              一键重置
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onClose}>
            收起
          </Button>
        </div>
      </div>

      {loading && <WorkbenchLoading message="正在加载洞察数据…" />}
      {!loading && error && <WorkbenchError message={error} retryLabel="重试" onRetry={onRetry} />}

      {!loading && !error && analytics && (
        <>
          <div className="sw-crm-kpi-strip">
            <button
              type="button"
              className="sw-crm-kpi-card"
              aria-pressed={!hasActiveDrilldown}
              onClick={onResetDrilldown}
            >
              <span className="sw-crm-kpi-value">{analytics.total}</span>
              <span className="sw-crm-kpi-label">范围内线索</span>
            </button>

            <button
              type="button"
              className="sw-crm-kpi-card"
              data-slot="insights-overdue-bar"
              aria-pressed={Boolean(activeFilters.overdue)}
              onClick={() => onDrilldown({ overdue: !activeFilters.overdue })}
            >
              <span className="sw-crm-kpi-value">{analytics.overdue}</span>
              <span className="sw-crm-kpi-label">
                {analytics.overdueRule.workHours} 工作小时超时
              </span>
            </button>
          </div>

          <div className="sw-crm-drill-section">
            <h3 className="sw-crm-drill-heading">按阶段承接</h3>
            {LEAD_STAGES.map(stage => {
              const count = analytics.byStatus[stage.status] ?? 0;
              const selected = activeFilters.status === stage.status;
              return (
                <button
                  key={stage.status}
                  type="button"
                  className="sw-crm-drill-row"
                  aria-pressed={selected}
                  onClick={() => onDrilldown({ status: selected ? undefined : stage.status })}
                >
                  <span>{stage.label}</span>
                  <span className="sw-crm-num">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="sw-crm-drill-section">
            <h3 className="sw-crm-drill-heading">按意向评级</h3>
            {LEAD_GRADES.map(grade => {
              const count = analytics.byGrade[grade] ?? 0;
              const selected = activeFilters.grade === grade;
              return (
                <button
                  key={grade}
                  type="button"
                  className="sw-crm-drill-row"
                  aria-pressed={selected}
                  onClick={() => onDrilldown({ grade: selected ? undefined : grade })}
                >
                  <span>{grade} 级</span>
                  <span className="sw-crm-num">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="sw-crm-drill-section">
            <h3 className="sw-crm-drill-heading">按渠道来源</h3>
            {Object.entries(analytics.bySource).length === 0 ? (
              <span className="sw-crm-cell-sub">暂无来源分布</span>
            ) : (
              Object.entries(analytics.bySource).map(([sourceName, count]) => {
                const selected = activeFilters.source === sourceName;
                return (
                  <button
                    key={sourceName}
                    type="button"
                    className="sw-crm-drill-row"
                    aria-pressed={selected}
                    onClick={() => onDrilldown({ source: selected ? undefined : sourceName })}
                  >
                    <span>{channels && Object.hasOwn(channels.labelByCode, sourceName) ? channels.labelByCode[sourceName] : resolveScopeLabel(sourceName)}</span>
                    <span className="sw-crm-num">{count}</span>
                  </button>
                );
              })
            )}
          </div>
        </>
      )}
    </section>
  );
}
