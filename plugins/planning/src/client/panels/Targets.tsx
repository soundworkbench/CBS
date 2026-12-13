import React, { useContext, useMemo, useState } from 'react';
import { ViewTabs } from '../ui/page';
import { Card } from '../ui/cards';
import { CategoryAxisModule, LegendModule, LineSeriesModule, ModuleRegistry, NumberAxisModule, type AgCartesianChartOptions } from 'ag-charts-community';
import { AgCharts } from '../ui/chart';
import type { TargetTier } from '../../shared/legacy/target-tiers';
import type { Targets as Data, Unit } from '../../shared/panels';
import { DataState, useData } from '../api';
import { amount, ChapterGrid } from '../ui/grid';
import { PlanningTheme } from '../shell-layout';

ModuleRegistry.registerModules([CategoryAxisModule, LegendModule, LineSeriesModule, NumberAxisModule]);
const scenarios = ['compare', '达标', '挑战', 'simulation'] as const;
type Scenario = typeof scenarios[number];

function Trend({ data, scenario, pace }: { data: Data; scenario: Scenario; pace: number }) {
  const dark = useContext(PlanningTheme) === 'dark';
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const options = useMemo(() => {
    const styles = container && getComputedStyle(container);
    const [standardColor, stretchColor, actualColor] = ['--primary', '--cs-muted', '--cs-text-heading']
      .map((token) => styles?.getPropertyValue(token).trim() || undefined);
    const datum = [...(data.actual?.revenue == null ? [] : [{ year: String(data.actual.year), actual: data.actual.revenue }]),
      ...data.years.map((year) => {
        const standard = data.tiers.find((item) => item.year === year && item.tier === '达标')?.amount;
        const stretch = data.tiers.find((item) => item.year === year && item.tier === '挑战')?.amount;
        const simulated = standard === undefined || stretch === undefined ? undefined : standard + (stretch - standard) * pace / 100;
        return { year: String(year), standard, stretch, simulated };
      })];
    const name = (tier: TargetTier | '情景测算') => {
      const points = data.tiers.filter((item) => tier === '情景测算' || item.tier === tier);
      const labels = [points.some((item) => item.prefill) && '含预填', points.some((item) => item.proposed) && '含拟议'].filter(Boolean);
      return labels.length ? tier + '（' + labels.join('、') + '）' : tier;
    };
    const visible = (tier: TargetTier) => scenario === 'compare' || scenario === tier;
    const revenue = [data.actual?.revenue, ...datum.flatMap((point) => [
      visible('达标') && 'standard' in point ? point.standard : undefined,
      visible('挑战') && 'stretch' in point ? point.stretch : undefined,
      scenario === 'simulation' && 'simulated' in point ? point.simulated : undefined,
    ])].filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    const low = Math.min(...revenue);
    const high = Math.max(...revenue);
    const padding = high === low ? Math.max(Math.abs(high) * 0.05, 1) : (high - low) * 0.1;
    const min = low >= 0 ? Math.max(0, low - padding) : low - padding;
    return {
      data: datum, theme: dark ? 'ag-default-dark' : 'ag-default', skipCss: true, background: { visible: false },
      series: [
        ...(data.actual?.revenue != null ? [{ type: 'line', xKey: 'year', yKey: 'actual', yName: '基准年实际',
          stroke: actualColor, marker: { fill: actualColor, stroke: actualColor, size: 8 } } as const] : []),
        ...(visible('达标') ? [{ type: 'line', xKey: 'year', yKey: 'standard', yName: name('达标'), stroke: standardColor,
          marker: { fill: standardColor, stroke: standardColor, size: 5 } } as const] : []),
        ...(scenario === 'simulation' ? [{ type: 'line', xKey: 'year', yKey: 'simulated', yName: name('情景测算'), stroke: standardColor,
          marker: { fill: standardColor, stroke: standardColor, size: 5 } } as const] : []),
        ...(visible('挑战') ? [{ type: 'line', xKey: 'year', yKey: 'stretch', yName: name('挑战'), stroke: stretchColor,
          marker: { fill: stretchColor, stroke: stretchColor, size: 5 }, lineDash: [6, 4] as number[] } as const] : []),
      ],
      axes: { x: { type: 'category' }, y: { type: 'number', title: { text: '万元' }, nice: false,
        ...(revenue.length && { min, max: high + padding }) } },
      legend: { position: 'bottom' }, animation: { enabled: false },
    } satisfies AgCartesianChartOptions & { skipCss: boolean };
  }, [container, dark, data, scenario, pace]);
  return <div ref={setContainer} className="plan-trend" role="region" aria-label="三年收入目标图">{container && <AgCharts options={options} />}</div>;
}

function TargetContent({ data }: { data: Data }) {
  const [scenario, setScenario] = useState<Scenario>('compare');
  const [pace, setPace] = useState(50);
  const canSimulate = data.years.some((year) => data.tiers.filter((tier) => tier.year === year).length === 2);
  const hasData = data.actual?.revenue != null || (scenario === 'simulation' ? canSimulate
    : data.tiers.some(({ tier }) => scenario === 'compare' || tier === scenario));
  return <>
    <Card title="收入目标趋势">
      <ViewTabs<Scenario> label="情景调速" value={scenario} onChange={setScenario} options={scenarios.map((value) => ({
        value, label: value === 'compare' ? '两档对比' : value === 'simulation' ? '情景调速' : value,
        disabled: value === 'simulation' && !canSimulate,
      }))}>
        {scenario === 'simulation' && <label className="plan-block-label">挑战强度 {pace}%
          <input aria-label="挑战强度" type="range" min="0" max="100" step="5" value={pace} onChange={(event) => setPace(Number(event.target.value))} />
        </label>}
        {data.tiers.some(({ tier, prefill }) => prefill && (scenario === 'compare' || scenario === 'simulation' || scenario === tier)) &&
          <p className="plan-muted">含预填 · 目标待负责人确认</p>}
        {data.tiers.some(({ tier, proposed }) => proposed && (scenario === 'compare' || scenario === 'simulation' || scenario === tier)) &&
          <p className="plan-muted">含拟议 · 公司规划正本待批准</p>}
        {hasData ? <Trend data={data} scenario={scenario} pace={pace} /> : <p className="plan-message" role="status" data-state="empty">当前情景尚无收入目标。</p>}
        {data.actual && <p className="plan-muted">{data.actual.year} 年 1–{data.actual.month} 月累计出货额 {amount(data.actual.revenue)} 万元，毛利 {amount(data.actual.gross)} 万元</p>}
      </ViewTabs>
    </Card>
    {data.financial && <Card title="财务目标"><ChapterGrid table={data.financial} name="财务目标" wrap /></Card>}
    {data.scorecard && <Card title="财务与核心竞争力 · 4+4 指标"><ChapterGrid table={data.scorecard} name="财务与核心竞争力" wrap muteEmpty /></Card>}
    {data.positioning.length > 0 && <Card title="产品组合与定位">
      {data.positioning.map((table) => <ChapterGrid key={table.index} table={table} name={table.name} />)}
    </Card>}
  </>;
}

export function TargetsPanel({ unit }: { unit: Unit }) {
  const load = useData('targets', { line: unit.id });
  return <DataState load={load}>{(data) => <TargetContent data={data} />}</DataState>;
}
