import * as React from 'react'
import { DetailDrawer } from '../src/patterns'
import { GanttTimeline, StageStepper, TimelineList, type GanttItem } from '../src/records'
import { SampleHeader, SceneState, useShowcase } from './Sample'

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

export function TimelineSample() {
  const { scene } = useShowcase()
  const [selected, setSelected] = React.useState<GanttItem | null>(null)
  const items = scene === 'empty' ? [] : roadmap

  return <>
    <SampleHeader title="甘特时间轴"
      description="按阶段排布任务与里程碑，沿依赖线查看前后任务，开启「关键路径」定位影响交付日期的环节。示例为虚构的光学测量仪项目。" />
    <SceneState name="排期">
      <GanttTimeline title="项目排期"
        description="左右拖动时间轴，点击任务或里程碑查看详情"
        rangeStart="2026-01-01" rangeEnd="2026-12-31" today="2026-06-08"
        groups={phases} items={items} dependencies={items.length ? roadmapDependencies : []}
        selectedItemId={selected?.id ?? null} onSelectItem={setSelected} />
    </SceneState>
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
  </>
}
