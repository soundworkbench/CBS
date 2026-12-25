import React, { useEffect, useMemo, useRef, useState } from 'react';
import { WorkbenchChart, WorkbenchTrendChart } from '@soundworkbench/workbench-kit/charts';
import {
  Alert,
  DetailDrawer,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchForbidden,
  WorkbenchLoading,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import type { DealStage } from '../../../shared/deal-domain';
import {
  fetchDealForecast,
  formatConversionRate,
  formatForecastMoney,
  formatForecastPeriodLabel,
  isSamplesForecastAuthError,
  type DealForecastQuery,
  type DealForecastResponse,
  type ForecastUnit,
} from './api';
import { dealSamplesForecastStyles } from './styles';

export interface ForecastDrilldownSelection {
  reachedStage?: DealStage;
  period?: string;
}

export interface DealForecastDrawerProps {
  open: boolean;
  query: Omit<DealForecastQuery, 'unit'>;
  onClose(): void;
  onDrilldown(selection: ForecastDrilldownSelection): void;
}

const UNIT_TABS: readonly { key: ForecastUnit; label: string }[] = [
  { key: 'month', label: '按月' },
  { key: 'quarter', label: '按季' },
];

type ChartOptions = React.ComponentProps<typeof WorkbenchChart>['options'];

interface StackedPeriodDatum {
  period: string;
  label: string;
  count: number;
  totalAmount: number;
  weightedAmount: number;
  remainingAmount: number;
  weightedInvalid: boolean;
}

export function DealForecastDrawer({
  open,
  query,
  onClose,
  onDrilldown,
}: DealForecastDrawerProps) {
  const [unit, setUnit] = useState<ForecastUnit>('month');
  const [data, setData] = useState<DealForecastResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const seqRef = useRef(0);

  const queryKey = useMemo(() => JSON.stringify(query), [query]);

  useEffect(() => {
    if (!open) return;
    const seq = ++seqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchDealForecast({ ...query, unit }, controller.signal)
      .then(res => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setData(res);
      })
      .catch(err => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setData(null);
        setError(err);
      })
      .finally(() => {
        if (seq === seqRef.current) setLoading(false);
      });

    return () => controller.abort();
  }, [open, queryKey, unit, reloadTick]);

  const funnelChartData = useMemo(
    () =>
      (data?.funnel ?? []).map(stage => ({
        label: stage.label,
        count: stage.count,
      })),
    [data],
  );

  const stackedPeriodData = useMemo<StackedPeriodDatum[]>(
    () =>
      (data?.periods ?? []).map(bucket => {
        const totalAmount = Number(bucket.amount) || 0;
        const weightedInvalid = bucket.weightedAmount === null;
        const weightedAmount = weightedInvalid ? 0 : Math.max(0, Number(bucket.weightedAmount) || 0);
        const remainingAmount = Math.max(0, Number((totalAmount - weightedAmount).toFixed(2)));
        return {
          period: bucket.period,
          label: formatForecastPeriodLabel(bucket.period),
          count: bucket.count,
          totalAmount,
          weightedAmount,
          remainingAmount,
          weightedInvalid,
        };
      }),
    [data],
  );

  const stackedChartOptions = useMemo<ChartOptions>(() => {
    const tooltipRenderer = ({ datum }: { datum: StackedPeriodDatum }) => ({
      title: `统计区间：${datum.label}`,
      data: [
        { label: '商机笔数', value: `${datum.count} 笔` },
        { label: '预估总额', value: formatForecastMoney(datum.totalAmount) },
        {
          label: '加权预测额',
          value: datum.weightedInvalid ? '配置异常' : formatForecastMoney(datum.weightedAmount),
        },
      ],
    });

    return {
      data: stackedPeriodData,
      series: [
        {
          type: 'bar',
          xKey: 'label',
          yKey: 'weightedAmount',
          yName: '加权预测额',
          stacked: true,
          tooltip: { renderer: tooltipRenderer },
          listeners: {
            nodeClick: (event: { datum?: StackedPeriodDatum }) => {
              if (event.datum?.period) {
                onDrilldown({ period: event.datum.period });
              }
            },
          },
        },
        {
          type: 'bar',
          xKey: 'label',
          yKey: 'remainingAmount',
          yName: '预估总额减加权预测额',
          stacked: true,
          label: {
            enabled: true,
            placement: 'outside-end',
            formatter: ({ datum }: { datum: StackedPeriodDatum }) =>
              formatForecastMoney(datum.totalAmount),
          },
          tooltip: { renderer: tooltipRenderer },
          listeners: {
            nodeClick: (event: { datum?: StackedPeriodDatum }) => {
              if (event.datum?.period) {
                onDrilldown({ period: event.datum.period });
              }
            },
          },
        },
      ],
    } as unknown as ChartOptions;
  }, [stackedPeriodData, onDrilldown]);

  const isEmpty =
    data !== null &&
    data.funnel.every(stage => stage.count === 0) &&
    data.periods.length === 0;

  return (
    <DetailDrawer
      open={open}
      onOpenChange={next => {
        if (!next) onClose();
      }}
      className="sw-crm-lead-drawer"
      title="商机转化漏斗与加权预测"
      description="点击任意阶段或统计区间，联动筛选商机主表"
    >
      <style>{dealSamplesForecastStyles}</style>
      <div className="sw-crm-stack" data-testid="deal-forecast-drawer">
        {loading && !data ? (
          <WorkbenchLoading message="正在加载漏斗与加权预测…" />
        ) : error ? (
          isSamplesForecastAuthError(error) ? (
            <WorkbenchForbidden message={error.message} />
          ) : (
            <WorkbenchError
              message={error instanceof Error ? error.message : '加载预测数据失败'}
              retryLabel="重试"
              onRetry={() => setReloadTick(t => t + 1)}
            />
          )
        ) : isEmpty ? (
          <WorkbenchEmpty message="当前筛选条件下暂无可统计的商机数据" />
        ) : data ? (
          <>
            {data.warning && (
              <Alert variant="destructive" role="alert">
                {data.warning}，已暂停异常阶段的加权预测结果，请联系管理员核对配置。
              </Alert>
            )}

            <section className="sw-crm-dsf-card" aria-label="六阶段转化漏斗">
              <div className="sw-crm-dsf-head">
                <h4 className="sw-crm-dsf-title">六阶段转化漏斗</h4>
                <span className="sw-crm-dsf-muted">按实际到达阶段去重统计</span>
              </div>

              <WorkbenchTrendChart
                type="bar"
                label="六阶段到达商机数"
                data={funnelChartData}
                series={[{ key: 'count', label: '到达笔数', colorVar: '--chart-1' }]}
                height={180}
                formatValue={v => `${Math.round(v)} 笔`}
              />

              <div className="sw-crm-dsf-drill-list">
                {data.funnel.map((stage, index) => {
                  const rateLabel =
                    index === 0
                      ? '起始阶段'
                      : formatConversionRate(stage.conversionRate, stage.denominator);
                  return (
                    <button
                      key={stage.key}
                      type="button"
                      className="sw-crm-dsf-drill-btn"
                      data-testid={`forecast-stage-${stage.key}`}
                      onClick={() => onDrilldown({ reachedStage: stage.key })}
                    >
                      <span>{stage.label}</span>
                      <span className="sw-crm-dsf-drill-metrics">
                        <span>{stage.count} 笔</span>
                        <span className="sw-crm-dsf-muted">相邻转化率 {rateLabel}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="sw-crm-dsf-card" aria-label="在途商机加权预测">
              <div className="sw-crm-dsf-head">
                <h4 className="sw-crm-dsf-title">在途商机加权预测</h4>
                <WorkbenchTabs<ForecastUnit>
                  label="预测统计周期切换"
                  items={UNIT_TABS}
                  value={unit}
                  onChange={nextUnit => setUnit(nextUnit)}
                />
              </div>

              {stackedPeriodData.length === 0 ? (
                <WorkbenchEmpty message="当前范围内暂无在途商机预测" />
              ) : (
                <>
                  <WorkbenchChart
                    label="按期加权预测堆叠柱图"
                    options={stackedChartOptions}
                    height={240}
                  />

                  <div className="sw-crm-dsf-drill-list">
                    {stackedPeriodData.map(bucket => (
                      <button
                        key={bucket.period}
                        type="button"
                        className="sw-crm-dsf-drill-btn"
                        data-testid={`forecast-period-${bucket.period}`}
                        onClick={() => onDrilldown({ period: bucket.period })}
                      >
                        <span>{bucket.label}</span>
                        <span className="sw-crm-dsf-drill-metrics">
                          <span>{bucket.count} 笔</span>
                          <span>预估 {formatForecastMoney(bucket.totalAmount)}</span>
                          <span className="sw-crm-dsf-muted">
                            加权{' '}
                            {bucket.weightedInvalid
                              ? '配置异常'
                              : formatForecastMoney(bucket.weightedAmount)}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </section>
          </>
        ) : null}
      </div>
    </DetailDrawer>
  );
}
