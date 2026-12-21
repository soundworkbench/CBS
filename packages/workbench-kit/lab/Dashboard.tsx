import * as React from 'react'
import {
  DataCard, PageHeader, StatusPill, Table, TableBody, TableCell, TableFooter, TableHead, TableHeader,
  TableRow, WorkbenchStatCard, WorkbenchStatGrid, WorkbenchTabs,
} from '../src/patterns'
import { SystemBlueprintView, type BlueprintWorkbenchSpec } from '../src/blueprint'
import { WorkbenchTrendChart } from '../src/charts'
import { HeatmapMatrix, type HeatmapCell, type HeatmapCellContext, type HeatmapRow } from '../src/records'
import { BarChart3, Boxes, Briefcase, ClipboardCheck } from '../src/shared-icons'

const blueprint: BlueprintWorkbenchSpec = {
  id: 'delivery', title: '交付系统蓝图', subtitle: '从订单排期到出厂验收',
  domainNodes: [{ id: 'order', title: '销售订单' }, { id: 'batch', title: '交付批次' }, { id: 'inspection', title: '出厂检验' }],
  domainRelations: [
    { from: 'order', to: 'batch', label: '拆分排期' },
    { from: 'batch', to: 'inspection', label: '提交送检' },
  ],
  nodes: [{
    id: 'supply', title: '交付管理', children: [{
      id: 'plan', title: '履约计划', children: [
        { id: 'schedule', title: '批次排期', children: [
          { id: 'split', title: '订单拆分', summary: '按到货日期分配交付批次。', viewForm: '台账', tabs: ['待排期', '已排期'], status: 'in_progress' },
          { id: 'load', title: '产能核算', summary: '对照各组剩余工时。', viewForm: '看板', status: 'planned' },
        ] },
        { id: 'quality', title: '质量验收', children: [
          { id: 'test', title: '出厂检验单', summary: '按仪器编号记录实测值。', viewForm: '表单', status: 'in_progress' },
          { id: 'cert', title: '合格证归档', summary: '等待检验模板定版。', viewForm: '清单', status: 'blocked' },
        ] },
      ],
    }],
  }],
  architecture: {
    layers: [
      { id: 'plan', name: '排期', responsibility: '分配批次和交期', components: ['订单台账', '产能日历'] },
      { id: 'accept', name: '验收', responsibility: '逐台核验并归档', components: ['检验单', '合格证'] },
    ],
  },
}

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

function DeliveryMatrix() {
  const [selection, setSelection] = React.useState<HeatmapCellContext>()
  return (
    <HeatmapMatrix
      title="各产线月度交付与良率热力矩阵"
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

export function Dashboard() {
  const [chart, setChart] = React.useState<'bar' | 'line'>('bar')
  return <>
    <PageHeader title="经营驾驶舱" eyebrow="样例 C · 2026 年 6 月" description="工业仪器交付月报" />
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
    <SystemBlueprintView spec={blueprint} defaultTab="map" />
  </>
}
