import * as React from 'react'
import { SampleHeader, SceneState, useShowcase } from './Sample'
import {
  DataCard, StatusPill, Table, TableBody, TableCell, TableFooter, TableHead, TableHeader,
  TableRow, WorkbenchStatCard, WorkbenchStatGrid, WorkbenchTabs,
} from '../src/patterns'
import { WorkbenchTrendChart } from '../src/charts'
import { ComparisonMatrix, type ComparisonMatrixRow } from '../src/comparison-matrix'
import { HeatmapMatrix, type HeatmapCell, type HeatmapCellContext, type HeatmapRow } from '../src/records'
import { BarChart3, Boxes, Briefcase, ClipboardCheck } from '../src/shared-icons'

// Each monthly pair contains the number delivered and the production yield (%).
const production = [
  { title: '光学测量', plan: 40, monthly: [[24, 97.5], [22, 97.8], [32, 98.4], [34, 98.6], [36, 99.1], [40, 99.2]] },
  { title: '信号分析', plan: 32, monthly: [[20, 96.8], [18, 97.2], [26, 97.8], [26, 98.1], [28, 97.6], [30, 98.5]] },
  { title: '温度校准', plan: 28, monthly: [[16, 97.2], [14, 96.4], [20, 95.5], [20, 96.7], [22, 97.3], [24, 97.9]] },
  { title: '精密传感', plan: 20, monthly: [[12, 98.4], [10, 98.9], [16, 99.2], [16, 98.7], [18, 99.4], [20, 99.5]] },
] as const

const lines = production.map(({ title, plan, monthly }) => ({ title, plan, delivered: monthly[5][0] }))
const months = [80, 68, 90, 100, 110, 120].map((plan, index) => ({
  id: String(index + 1), label: `${index + 1}月`, plan,
  delivered: production.reduce((sum, line) => sum + line.monthly[index]![0], 0),
}))

const yieldLegend = [
  { level: 0, label: '<96%' }, { level: 1, label: '96–96.9%' }, { level: 2, label: '97–97.9%' },
  { level: 3, label: '98–98.9%' }, { level: 4, label: '≥99%' },
] as const

const matrixRows: HeatmapRow[] = production.map(({ title, monthly }) => ({
  id: title,
  label: title,
  cells: Object.fromEntries(monthly.map(([delivered, rate], index) => {
    const month = months[index]!
    const cell: HeatmapCell = {
      value: rate,
      display: `${delivered} 台 · ${rate.toFixed(1)}%`,
      level: rate >= 99 ? 4 : rate >= 98 ? 3 : rate >= 97 ? 2 : rate >= 96 ? 1 : 0,
      note: `${title} ${month.label}交付 ${delivered} 台，占当月交付量的 ${(100 * delivered / month.delivered).toFixed(1)}%，良率 ${rate.toFixed(1)}%。`,
    }
    return [month.id, cell]
  })),
}))

const comparisonColumns = [
  { id: 'a', label: 'A10', badge: <StatusPill>基准</StatusPill> },
  { id: 'b', label: 'A20', badge: <StatusPill tone="ok">推荐</StatusPill> },
  { id: 'c', label: 'A30' },
  { id: 'd', label: 'A40' },
]

const verified = { value: 'verified', display: <StatusPill tone="ok">已验证</StatusPill> }
const comparisonRows: ComparisonMatrixRow[] = [
  { id: 'pattern', group: '拾音性能', label: '指向性',
    cells: { a: '心形', b: '心形', c: '超心形', d: '全向' } },
  { id: 'noise', group: '拾音性能', label: '底噪 (dBA)',
    cells: { a: 18, b: 12, c: 16, d: 15 } },
  { id: 'peak', group: '拾音性能', label: '最大声压级 (dB)',
    cells: { a: 120, b: 132, c: 128, d: 124 } },
  { id: 'rate', group: '数字接口', label: '采样率 (kHz)',
    cells: { a: 48, b: 48, c: 48, d: 48 } },
  { id: 'monitor', group: '数字接口', label: '实时监听',
    cells: { a: false, b: true, c: true, d: false } },
  { id: 'port', group: '数字接口', label: '连接方式',
    cells: { a: 'USB-C', b: 'USB-C', c: 'USB-C', d: 'USB-C' } },
  { id: 'check', group: '验证进度', label: '声学校准',
    cells: { a: verified, b: verified, c: verified,
      d: { value: 'pending', display: <StatusPill tone="warn">待复测</StatusPill> } } },
]

function DeliveryMatrix() {
  const [selection, setSelection] = React.useState<HeatmapCellContext>()
  return (
    <HeatmapMatrix
      title="交付与良率"
      description={<span role="status">{selection?.cell.note ?? '每格显示交付台数和良率。选择单元格查看当月交付占比。'}</span>}
      columns={months}
      rows={matrixRows}
      legend={yieldLegend}
      selectedCell={selection}
      onCellClick={setSelection}
    />
  )
}

const totals = lines.reduce((sum, row) => ({
  plan: sum.plan + row.plan, delivered: sum.delivered + row.delivered,
}), { plan: 0, delivered: 0 })

function DeliveryCells({ plan, delivered }: { plan: number; delivered: number }) {
  return <>
    <TableCell align="right">{plan}</TableCell>
    <TableCell align="right">{delivered}</TableCell>
    <TableCell align="right">{(100 * delivered / plan).toFixed(1)}%</TableCell>
    <TableCell>{delivered === plan ? <StatusPill tone="ok">达标</StatusPill>
      : <StatusPill tone="warn">差 {plan - delivered} 台</StatusPill>}</TableCell>
  </>
}

function DeliveryReport() {
  const [chart, setChart] = React.useState<'bar' | 'line'>('bar')
  return <>
    <WorkbenchStatGrid>
      <WorkbenchStatCard icon={Briefcase} label="签约金额" value="328 万元"
        description={<><StatusPill tone="neutral">新增 12 单</StatusPill>本月签约</>} />
      <WorkbenchStatCard icon={Boxes} label="实际交付" value="114 台"
        description={<><StatusPill tone="ok">+10 台</StatusPill>上月交付 104 台</>} />
      <WorkbenchStatCard icon={BarChart3} label="计划达成率" value="95.0%"
        description={<><StatusPill tone="warn">差 5.0%</StatusPill>计划 120 台</>} />
      <WorkbenchStatCard icon={ClipboardCheck} label="待交付" value="6 台"
        description={<><StatusPill tone="warn">2 条产品线</StatusPill>尚未达标</>} />
    </WorkbenchStatGrid>
    <div className="lab-pair lab-delivery">
      <DataCard title="上半年交付趋势（台）" actions={
        <WorkbenchTabs<'bar' | 'line'> label="图表类型" value={chart} onChange={setChart}
          items={[{ key: 'bar', label: '柱状' }, { key: 'line', label: '折线' }]} />}>
        <div className="lab-pad">
          <WorkbenchTrendChart type={chart} label="月度交付量" data={months} height={184} yTicks={[0, 40, 80, 120]}
            series={[{ key: 'plan', label: '计划', colorVar: '--sw-accent' }, { key: 'delivered', label: '实际' }]} />
        </div>
      </DataCard>
      <DataCard title="本月产品线明细">
        <Table aria-label="各产品线交付量">
          <TableHeader><TableRow>
            <TableHead scope="col">产品线</TableHead>
            {['计划', '实际', '达成率'].map(title => <TableHead key={title} scope="col" align="right">{title}</TableHead>)}
            <TableHead scope="col">进度</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {lines.map(row => <TableRow key={row.title}>
              <TableCell>{row.title}</TableCell>
              <DeliveryCells {...row} />
            </TableRow>)}
          </TableBody>
          <TableFooter>
            <TableRow><TableHead scope="row">合计</TableHead><DeliveryCells {...totals} /></TableRow>
          </TableFooter>
        </Table>
      </DataCard>
    </div>
    <DeliveryMatrix />
    <ComparisonMatrix title="方案参数对比" columns={comparisonColumns} rows={comparisonRows} />
  </>
}

const emptyStats = [
  [Briefcase, '签约金额'], [Boxes, '实际交付'], [BarChart3, '计划达成率'], [ClipboardCheck, '待交付'],
] as const

function EmptyReport() {
  return <>
    <WorkbenchStatGrid>
      {emptyStats.map(([icon, label]) =>
        <WorkbenchStatCard key={label} icon={icon} label={label} value="—" description="本月暂无数据" />)}
    </WorkbenchStatGrid>
    <DataCard title="上半年交付趋势（台）">
      <WorkbenchTrendChart type="bar" label="月度交付量" data={[]} height={184} series={[{ key: 'delivered', label: '实际' }]} />
    </DataCard>
    <HeatmapMatrix title="交付与良率" columns={months} rows={[]} />
    <ComparisonMatrix title="方案参数对比" columns={comparisonColumns} rows={[]} />
  </>
}

export function MetricsSample() {
  const { scene } = useShowcase()
  return <>
    <SampleHeader title="指标与对比"
      description="指标卡、趋势图、明细表、热力矩阵与方案参数对比统一展示，支持差异项筛选。示例为虚构的 2026 年 6 月交付与样机数据。" />
    <SceneState name="交付数据">{scene === 'empty' ? <EmptyReport /> : <DeliveryReport />}</SceneState>
  </>
}
