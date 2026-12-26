import React, { useEffect, useMemo, useRef, useState } from 'react';
import { WorkbenchChart, type WorkbenchChartProps } from '@soundworkbench/workbench-kit/charts';
import {
  Alert,
  Badge,
  Button,
  DetailDrawer,
  EmptyState,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchLoading,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { RefreshCw } from 'lucide-react';
import type { DealStage } from '../../../shared/deal-domain';
import { isAuthError } from '../../api';
import {
  fetchDealForecast,
  formatCentsMoney,
  formatPeriodLabel,
  parseDecimalCents,
  type DealForecastQuery,
  type DealForecastResponse,
  type DealForecastUnit,
} from './api';
import { dealSamplesForecastStyles } from './styles';

export interface ForecastDrilldownTarget {
  reachedStage?: DealStage;
  period?: string;
}

export interface DealForecastDrawerProps {
  open: boolean;
  query: Omit<DealForecastQuery, 'unit'>;
  activeReachedStage?: DealStage;
  activePeriod?: string;
  onClose(): void;
  onDrilldown(target: ForecastDrilldownTarget): void;
}

const UNIT_TABS: readonly { key: DealForecastUnit; label: string }[] = [
  { key: 'month', label: '按月' },
  { key: 'quarter', label: '按季' },
];

export function formatConversionRate(rate: number | null, denominator: number): string {
  if (denominator <= 0 || rate === null || !Number.isFinite(rate)) {
    return '暂无';
  }
  const pct = Math.round(rate * 1000) / 10;
  return `${Number.isInteger(pct) ? String(pct) : pct.toFixed(1)}%`;
}

export function DealForecastDrawer({
  open,
  query,
  activeReachedStage,
  activePeriod,
  onClose,
  onDrilldown,
}: DealForecastDrawerProps) {
  const [unit, setUnit] = useState<DealForecastUnit>('month');
  const [data, setData] = useState<DealForecastResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const seqRef = useRef(0);

  const queryKey = useMemo(
    () =>
      JSON.stringify({
        view: query.view,
        stage: query.stage,
        controlLevel: query.controlLevel,
        priorityGrade: query.priorityGrade,
        keyDeal: query.keyDeal,
        starred: query.starred,
        health: query.health,
        accountId: query.accountId,
        ownerId: query.ownerId,
        productLine: query.productLine,
        region: query.region,
        keyword: query.keyword,
        reachedStage: query.reachedStage,
        period: query.period,
      }),
    [
      query.view,
      query.stage,
      query.controlLevel,
      query.priorityGrade,
      query.keyDeal,
      query.starred,
      query.health,
      query.accountId,
      query.ownerId,
      query.productLine,
      query.region,
      query.keyword,
      query.reachedStage,
      query.period,
    ],
  );

  // Lazy load: only fetch when drawer is open; discard stale responses on rapid switch
  useEffect(() => {
    if (!open) return;
    const seq = ++seqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setForbiddenMessage(null);
    setErrorMessage(null);

    fetchDealForecast({ ...query, unit }, controller.signal)
      .then(res => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setData(res);
      })
      .catch(err => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setData(null);
        if (isAuthError(err)) {
          setForbiddenMessage(err.message);
        } else {
          setErrorMessage(err instanceof Error ? err.message : '加载预测下钻数据失败');
        }
      })
      .finally(() => {
        if (seq === seqRef.current) setLoading(false);
      });

    return () => controller.abort();
  }, [open, unit, queryKey, reloadTick]);

  const maxFunnelCount = useMemo(
    () => Math.max(1, ...(data?.funnel.map(item => item.count) ?? [0])),
    [data],
  );

  const chartRows = useMemo(() => {
    if (!data) return [];
    return data.periods.map(item => {
      const amountCents = parseDecimalCents(item.amount);
      const weightedCents =
        item.weightedAmount !== null ? parseDecimalCents(item.weightedAmount) : null;
      const remainderCents =
        weightedCents !== null ? Math.max(0, amountCents - weightedCents) : amountCents;
      return {
        period: item.period,
        periodLabel: formatPeriodLabel(item.period),
        count: item.count,
        amountCents,
        weightedCents,
        remainderCents,
        amountNum: amountCents / 100,
        weightedNum: weightedCents !== null ? weightedCents / 100 : 0,
        remainderNum: remainderCents / 100,
        amountText: formatCentsMoney(amountCents),
        weightedText: weightedCents !== null ? formatCentsMoney(weightedCents) : '配置异常暂停',
      };
    });
  }, [data]);

  const chartOptions = useMemo<WorkbenchChartProps['options']>(() => {
    const tooltipRenderer = (params: { datum?: unknown }) => {
      const datum = params.datum as (typeof chartRows)[number] | undefined;
      if (!datum) return '';
      return {
        title: datum.periodLabel,
        content: `笔数：${datum.count} 笔 | 预估总额：${datum.amountText} | 加权预测额：${datum.weightedText}`,
      };
    };

    return {
      data: chartRows,
      legend: { enabled: false },
      series: [
        {
          type: 'bar',
          xKey: 'periodLabel',
          yKey: 'weightedNum',
          yName: '加权预测额',
          stacked: true,
          tooltip: { renderer: tooltipRenderer },
        },
        {
          type: 'bar',
          xKey: 'periodLabel',
          yKey: 'remainderNum',
          yName: '预估总额减加权预测额',
          stacked: true,
          label: {
            enabled: true,
            placement: 'outside-end',
            formatter: (params: { datum?: unknown }) => {
              const datum = params.datum as (typeof chartRows)[number] | undefined;
              return datum ? datum.amountText : '';
            },
          },
          tooltip: { renderer: tooltipRenderer },
        },
      ],
      listeners: {
        seriesNodeClick: (event: { datum?: unknown }) => {
          const datum = event.datum as (typeof chartRows)[number] | undefined;
          if (datum?.period) {
            onDrilldown({ period: datum.period });
          }
        },
      },
    } as WorkbenchChartProps['options'];
  }, [chartRows, onDrilldown]);

  const isEmpty =
    Boolean(data) &&
    data!.funnel.every(item => item.count === 0) &&
    data!.periods.length === 0;

  return (
    <DetailDrawer
      open={open}
      onOpenChange={next => {
        if (!next) onClose();
      }}
      className="sw-crm-lead-drawer sw-crm-dsf-forecast-drawer"
      recordKey={`forecast-${unit}`}
      title="预测下钻"
      description="按当前权限与视图筛选聚合，点击阶段或区间可联动回商机列表"
      footer={
        <div className="sw-crm-dsf-head">
          <span className="sw-crm-dsf-muted sw-crm-dsf-num">
            {data ? `配置版本 ${data.configVersion}` : '按需加载'}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => setReloadTick(t => t + 1)}
          >
            <RefreshCw size={14} aria-hidden />
            <span>刷新数据</span>
          </Button>
        </div>
      }
    >
      <style>{dealSamplesForecastStyles}</style>

      <div className="sw-crm-dsf-forecast-body" data-testid="deal-forecast-drawer">
        {loading && !data ? (
          <WorkbenchLoading message="正在计算六阶段漏斗与加权预测…" />
        ) : forbiddenMessage ? (
          <WorkbenchForbidden message={forbiddenMessage} />
        ) : errorMessage ? (
          <WorkbenchError
            message={errorMessage}
            retryLabel="重试"
            onRetry={() => setReloadTick(t => t + 1)}
          />
        ) : data ? (
          <>
            {(data.warning || data.invalidStages.length > 0) && (
              <Alert variant="destructive" role="alert">
                {data.warning || '阶段赢率配置异常'}，已暂停受影响区间的加权预测结果，请核查底座赢率配置。
              </Alert>
            )}

            {isEmpty ? (
              <EmptyState
                title="暂无预测数据"
                description="当前权限与筛选条件下没有可统计的商机记录。"
              />
            ) : (
              <>
                <section className="sw-crm-dsf-panel" aria-label="六阶段转化漏斗">
                  <div className="sw-crm-dsf-head">
                    <h4 className="sw-crm-dsf-title">六阶段转化漏斗</h4>
                    <span className="sw-crm-dsf-muted">点击阶段按实际到达下钻</span>
                  </div>
                  <div className="sw-crm-dsf-funnel-list">
                    {data.funnel.map(stage => {
                      const widthPct = Math.max(
                        stage.count > 0 ? 6 : 0,
                        Math.round((stage.count / maxFunnelCount) * 100),
                      );
                      const rateText = formatConversionRate(
                        stage.conversionRate,
                        stage.denominator,
                      );
                      const selected = activeReachedStage === stage.key;
                      return (
                        <button
                          key={stage.key}
                          type="button"
                          className="sw-crm-dsf-funnel-btn"
                          aria-pressed={selected}
                          data-testid={`forecast-funnel-${stage.key}`}
                          onClick={() => onDrilldown({ reachedStage: stage.key })}
                        >
                          <div className="sw-crm-dsf-funnel-row">
                            <strong>{stage.label}</strong>
                            <span className="sw-crm-dsf-num">
                              {stage.count} 笔 · 相邻转化 {rateText}
                            </span>
                          </div>
                          <div className="sw-crm-dsf-funnel-track" aria-hidden="true">
                            <div
                              className="sw-crm-dsf-funnel-bar"
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="sw-crm-dsf-panel" aria-label="加权预测堆叠柱图">
                  <div className="sw-crm-dsf-head">
                    <h4 className="sw-crm-dsf-title">在途商机加权预测</h4>
                    <WorkbenchTabs<DealForecastUnit>
                      label="预测统计周期切换"
                      items={UNIT_TABS}
                      value={unit}
                      onChange={setUnit}
                    />
                  </div>

                  {chartRows.length === 0 ? (
                    <EmptyState
                      title="暂无在途商机预测"
                      description="当前筛选下无在途商机可归入预测区间。"
                    />
                  ) : (
                    <>
                      <WorkbenchChart
                        label="在途商机加权预测堆叠柱图"
                        options={chartOptions}
                        height={240}
                      />

                      <ul className="sw-crm-dsf-legend" aria-label="加权预测图例">
                        <li>
                          <span className="sw-crm-dsf-swatch sw-crm-dsf-swatch-weighted" aria-hidden />
                          加权预测额
                        </li>
                        <li>
                          <span className="sw-crm-dsf-swatch sw-crm-dsf-swatch-remainder" aria-hidden />
                          预估总额减加权预测额（柱顶标预估总额）
                        </li>
                      </ul>

                      <div className="sw-crm-dsf-period-list">
                        {chartRows.map(row => {
                          const selected = activePeriod === row.period;
                          return (
                            <button
                              key={row.period}
                              type="button"
                              className="sw-crm-dsf-period-btn sw-crm-dsf-num"
                              aria-pressed={selected}
                              data-testid={`forecast-period-${row.period}`}
                              onClick={() => onDrilldown({ period: row.period })}
                            >
                              <strong>{row.periodLabel}</strong>
                              <Badge variant="secondary">{row.count} 笔</Badge>
                              <span>预估 {row.amountText}</span>
                              <span>加权 {row.weightedText}</span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </section>
              </>
            )}
          </>
        ) : null}
      </div>
    </DetailDrawer>
  );
}
