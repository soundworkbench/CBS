import * as React from 'react'
import { LabQuery, SampleHeader } from './Sample'
import {
  DataCard, DetailDrawer, StatusPill, Table, TableBody, TableCell, TableFooter, TableHead, TableHeader,
  TableRow, WorkbenchStatCard, WorkbenchStatGrid, WorkbenchTabs,
} from '../src/patterns'
import { SystemBlueprintView, type BlueprintWorkbenchSpec } from '../src/blueprint'
import { WorkbenchTrendChart } from '../src/charts'
import {
  GanttTimeline, HeatmapMatrix, InlineEditableTable, StageStepper, TimelineList,
  type GanttItem, type HeatmapCell, type HeatmapCellContext, type HeatmapRow, type InlineEditableColumn, type InlineEditableRow,
} from '../src/records'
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

const goalColumns: InlineEditableColumn[] = [
  { key: 'line', label: '产品线' },
  ...['7月', '8月', '9月'].map(label => ({
    key: label, label, inputType: 'number' as const, unit: '台', editable: true,
    validate: (value: string) => value && Number.isInteger(Number(value)) && Number(value) >= 0
      ? null : '请输入非负整数',
  })),
  { key: 'total', label: '季度合计', inputType: 'number', unit: '台' },
]

function QuarterlyGoals() {
  const [goals, setGoals] = React.useState<InlineEditableRow[]>(() => lines.map(({ title, plan }) => ({
    id: title, values: { line: title, '7月': plan, '8月': plan + 2, '9月': plan + 4 },
  })))
  return <DataCard data-lab-section="editable-table" title="季度目标行内微调表"
    actions={<span className="lab-note">点击月度目标编辑，Enter 保存，Esc 撤销</span>}>
    <InlineEditableTable aria-label="季度目标行内微调表" columns={goalColumns}
      rows={goals.map(({ id, values }) => ({
        id, values: { ...values, total: Number(values['7月']) + Number(values['8月']) + Number(values['9月']) },
      }))}
      onCommitCell={(id, key, value) => setGoals(rows => rows.map(row => row.id === id
        ? { ...row, values: { ...row.values, [key]: value } }
        : row))} />
  </DataCard>
}

const phases = [
  { id: 'design', title: '方案设计', subtitle: '需求与规格' },
  { id: 'prototype', title: '样机研制', subtitle: '装调与测试' },
  { id: 'delivery', title: '试产交付', subtitle: '首批 12 台' },
  { id: 'rollout', title: '批量交付与二期迭代', subtitle: '量产与升级' },
]

const roadmap: GanttItem[] = [
  { id: 'scope', groupId: 'design', code: 'RD-01', title: '测量需求确认', owner: '产品组',
    start: '2026-01-05', end: '2026-01-30', progress: 100, tone: 'success', statusLabel: '已完成',
    summary: '确认量程、重复精度和现场安装条件。' },
  { id: 'optics', groupId: 'design', code: 'RD-02', title: '光路与结构设计', owner: '光学组',
    start: '2026-01-19', end: '2026-02-26', progress: 100, tone: 'success', statusLabel: '已完成',
    summary: '完成镜组公差分析，提交结构图与物料清单。' },
  { id: 'freeze', groupId: 'design', code: 'M-01', title: '方案冻结', owner: '评审组',
    start: '2026-02-27', end: '2026-02-27', kind: 'milestone', tone: 'success', statusLabel: '已通过',
    summary: '锁定光路、机壳和接口规格，转入样机研制。' },
  { id: 'assembly', groupId: 'prototype', code: 'RD-03', title: '首台样机装调', owner: '工程组',
    start: '2026-03-02', end: '2026-03-31', progress: 100, tone: 'success', statusLabel: '已完成',
    summary: '完成光轴校准和采集板联调，记录首台测量基线。' },
  { id: 'test', groupId: 'prototype', code: 'RD-04', title: '温漂与精度测试', owner: '测试组',
    start: '2026-03-23', end: '2026-04-23', progress: 100, tone: 'success', statusLabel: '已完成',
    summary: '复核高低温循环下的测量偏差，更新补偿参数。' },
  { id: 'verify', dependsOn: ['assembly', 'test'], groupId: 'prototype', code: 'M-02', title: '样机验证', owner: '质量组',
    start: '2026-04-24', end: '2026-04-24', kind: 'milestone', tone: 'success', statusLabel: '已通过',
    summary: '样机达到精度要求，批准首批试产。' },
  { id: 'parts', groupId: 'delivery', code: 'DL-01', title: '关键器件备料', owner: '供应组',
    start: '2026-04-27', end: '2026-06-10', progress: 83, tone: 'warning', statusLabel: '有风险',
    summary: '已备齐 10 套器件，剩余 2 套镜组待复检。' },
  { id: 'pilot', groupId: 'delivery', code: 'DL-02', title: '小批试产与校准', owner: '制造组',
    start: '2026-05-18', end: '2026-06-17', progress: 67, tone: 'info', statusLabel: '进行中',
    summary: '分批装配并逐台校准，已有 8 台通过出厂测试。' },
  { id: 'review', dependsOn: ['parts', 'pilot'], groupId: 'delivery', code: 'M-03', title: '试产评审', owner: '评审组',
    start: '2026-06-18', end: '2026-06-18', kind: 'milestone', tone: 'info', statusLabel: '待评审',
    summary: '核对首批良率、装配工时和校准记录，确认放行条件。' },
  { id: 'ship', groupId: 'delivery', code: 'DL-03', title: '首批交付', owner: '交付组',
    start: '2026-06-19', end: '2026-06-30', tone: 'neutral', statusLabel: '待启动',
    summary: '按批次交付 12 台仪器，随附校准证书和验收清单。' },
  { id: 'batch', groupId: 'rollout', code: 'DL-04', title: '批量装配与交付', owner: '交付组',
    start: '2026-07-06', end: '2026-09-25', tone: 'neutral', statusLabel: '待启动',
    summary: '分批完成出厂校准和现场验收，汇总运行反馈。' },
  { id: 'upgrade', groupId: 'rollout', code: 'RD-05', title: '二期精度优化', owner: '工程组',
    start: '2026-09-28', end: '2026-12-11', tone: 'neutral', statusLabel: '待启动',
    summary: '依据现场温漂数据优化补偿算法，复测各量程精度。' },
  { id: 'acceptance', groupId: 'rollout', code: 'M-04', title: '二期验收', owner: '质量组',
    start: '2026-12-18', end: '2026-12-18', kind: 'milestone', tone: 'info', statusLabel: '待验收',
    summary: '核对精度复测报告与现场反馈，确认升级版本。' },
]

const roadmapDependencies = [
  { fromId: 'verify', toId: 'parts', lagDays: 3 },
  { fromId: 'verify', toId: 'pilot', lagDays: 24 },
  { fromId: 'review', toId: 'ship', lagDays: 1 },
]

function DeliveryRoadmap() {
  const lab = React.useContext(LabQuery)
  const [selected, setSelected] = React.useState<GanttItem | null>(null)
  const anchor = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (lab?.get('focus') === 'gantt') {
      anchor.current?.scrollIntoView?.({ block: 'start' })
    }
  }, [lab])

  return <div data-lab-section="gantt" ref={anchor}>
    <GanttTimeline title="2026 全年产品研发与交付路线图"
      description="光学测量仪 · 左右拖动时间轴，点击任务或里程碑查看详情"
      rangeStart="2026-01-01" rangeEnd="2026-12-31" today="2026-06-08"
      groups={phases} items={roadmap} dependencies={roadmapDependencies}
      selectedItemId={selected?.id ?? null} onSelectItem={setSelected} />
    {selected && <DetailDrawer open onOpenChange={open => { if (!open) setSelected(null) }}
      title={selected.title} code={selected.code} status={selected.statusLabel}
      description={[selected.owner, selected.start === selected.end ? selected.start : `${selected.start} 至 ${selected.end}`,
        selected.progress != null && `进度 ${selected.progress}%`].filter(Boolean).join(' · ')}>
      <div className="lab-stack">
        <StageStepper readonly aria-label="所属阶段" currentStepId={selected.groupId}
          steps={phases.map(({ id, title }) => ({ id, label: title }))} />
        <section className="lab-activity">
          <h3>排期详情</h3>
          <TimelineList label="排期详情" items={[
            { id: selected.id, actor: selected.owner, time: selected.start, dateTime: selected.start,
              role: selected.kind === 'milestone' ? '里程碑' : '计划开始', status: 'info', detail: selected.summary },
            ...roadmap.filter(item => item.groupId === selected.groupId && item.id !== selected.id
              && item.kind === 'milestone' && item.start >= selected.end).map(item => ({
              id: item.id, actor: item.owner, time: item.start, dateTime: item.start, role: '下一里程碑',
              status: 'info' as const, detail: item.title,
            })),
          ]} />
        </section>
      </div>
    </DetailDrawer>}
  </div>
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
    <SampleHeader title="经营驾驶舱" eyebrow="样例 C · 2026 年 6 月" description="工业仪器交付月报" />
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
    <QuarterlyGoals />
    <DeliveryRoadmap />
    <SystemBlueprintView spec={blueprint} defaultTab="map" />
  </>
}
