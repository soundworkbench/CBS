import React, { useMemo, useState } from 'react';
import { ViewTabs } from '../ui/page';
import { Card } from '../ui/cards';
import type { AgCartesianChartOptions } from 'ag-charts-community';
import { AgCharts } from '../ui/chart';
import type { TargetTier } from '../../shared/legacy/target-tiers';
import type { Targets as Data, Unit } from '../../shared/panels';
import { DataState, useData } from '../api';
import { amount, ChapterGrid } from '../ui/grid';
import { Label, EmptyState, Input, WorkbenchTrendChart } from '@soundworkbench/workbench-kit';

const scenarios = ['compare', '达标', '挑战', 'simulation'] as const;
type Scenario = typeof scenarios[number];

function Trend({ data, scenario, pace }: { data: Data; scenario: Scenario; pace: number }) {
  const points = useMemo(() => data.years.map(year => {
    const standard = data.tiers.find(item => item.year === year && item.tier === '达标')?.amount;
    const stretch = data.tiers.find(item => item.year === year && item.tier === '挑战')?.amount;
    const simulated = standard === undefined || stretch === undefined ? undefined : standard + (stretch - standard) * pace / 100;
    return { label: String(year), standard, stretch, simulated };
  }), [data, pace]);
  const name = (tier: TargetTier | '情景测算') => {
    const tiers = data.tiers.filter(item => tier === '情景测算' || item.tier === tier);
    const labels = [tiers.some(item => item.prefill) && '含预填', tiers.some(item => item.proposed) && '含拟议'].filter(Boolean);
    return labels.length ? tier + '（' + labels.join('、') + '）' : tier;
  };
  const series = [
    { key: 'standard', label: name('达标'), colorVar: '--chart-1', show: scenario === 'compare' || scenario === '达标' },
    { key: 'stretch', label: name('挑战'), colorVar: '--chart-2', show: scenario === 'compare' || scenario === '挑战' },
    { key: 'simulated', label: name('情景测算'), colorVar: '--chart-3', show: scenario === 'simulation' },
  ] as const;
  const active = series.filter(({ show, key }) => show && points.some(point => point[key] !== undefined));
  // The lightweight chart treats absent values as zero. Keep gaps in sparse projections.
  if (active.length && points.every(point => active.every(({ key }) => Number.isFinite(point[key])))) {
    return <>
      <p className="plan-muted">{active.length === 1 && active[0].label + ' · '}单位为万元</p>
      <WorkbenchTrendChart type="line" label="三年收入目标图" data={points} series={active} formatValue={amount} />
    </>;
  }
  const actual = data.actual?.revenue == null ? [] : [{ label: String(data.actual.year), actual: data.actual.revenue }];
  const options: AgCartesianChartOptions = {
    data: [...actual, ...points],
    series: [
      ...actual.map(() => ({ type: 'line' as const, xKey: 'label', yKey: 'actual', yName: '基准年实际', marker: { size: 8 } })),
      ...active.map(({ key, label }) => ({ type: 'line' as const, xKey: 'label', yKey: key, yName: label,
        marker: { size: 5 }, lineDash: key === 'stretch' ? [6, 4] : undefined })),
    ],
    axes: { x: { type: 'category' }, y: { type: 'number', title: { text: '万元' } } },
    legend: { position: 'bottom' }, animation: { enabled: false },
  };
  return <AgCharts options={options} />;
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
        {scenario === 'simulation' && <Label className="plan-block-label">挑战强度 {pace}%
          <Input aria-label="挑战强度" type="range" min="0" max="100" step="5" value={pace} onChange={(event) => setPace(Number(event.target.value))} />
        </Label>}
        {data.tiers.some(({ tier, prefill }) => prefill && (scenario === 'compare' || scenario === 'simulation' || scenario === tier)) &&
          <p className="plan-muted">含预填 · 目标待负责人确认</p>}
        {data.tiers.some(({ tier, proposed }) => proposed && (scenario === 'compare' || scenario === 'simulation' || scenario === tier)) &&
          <p className="plan-muted">含拟议 · 公司规划正本待批准</p>}
        {hasData ? <Trend data={data} scenario={scenario} pace={pace} /> : <EmptyState title="当前情景尚无收入目标。" />}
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
