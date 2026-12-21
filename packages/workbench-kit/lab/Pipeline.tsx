import * as React from 'react'
import { Button, DetailDrawer, Input, PageHeader, StatusPill } from '../src/patterns'
import { RelatedRecordsSection, StageKanbanBoard, StageStepper, TimelineList, type TimelineItem } from '../src/records'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader,
  DialogTitle, DialogTrigger,
} from '../src/ui/dialog'

const stages = [
  { id: 'lead', title: '需求确认', description: '核对范围', tone: 'neutral' },
  { id: 'proposal', title: '方案报价', description: '确认预算', tone: 'info' },
  { id: 'review', title: '商务评审', description: '审核条款', tone: 'warn' },
  { id: 'won', title: '已签约', description: '归档合同', tone: 'ok' },
] as const

interface Opportunity {
  code: string
  title: string
  stage: string
  amount: number
  team: string
}

const initial: Opportunity[] = [
  { code: 'OP-201', title: '光学检测线扩容', stage: 'lead', amount: 42, team: '光学组' },
  { code: 'OP-202', title: '计量室温控改造', stage: 'lead', amount: 18, team: '热工组' },
  { code: 'OP-203', title: '电机耐久测试平台', stage: 'proposal', amount: 86, team: '传感组' },
  { code: 'OP-204', title: '多轴振动采集系统', stage: 'proposal', amount: 34, team: '信号组' },
  { code: 'OP-205', title: '高温炉红外监测', stage: 'review', amount: 52, team: '热工组' },
  { code: 'OP-206', title: '精密装配位移检测', stage: 'review', amount: 28, team: '传感组' },
  { code: 'OP-207', title: '光谱仪批量交付', stage: 'won', amount: 76, team: '光学组' },
  { code: 'OP-208', title: '信号源年度校准', stage: 'won', amount: 16, team: '信号组' },
]

function total(items: Opportunity[]) {
  return items.reduce((sum, item) => sum + item.amount, 0).toLocaleString('zh-CN') + ' 万元'
}

function CreateOpportunity({ onCreate }: { onCreate(title: string, amount: number): void }) {
  const [open, setOpen] = React.useState(false)
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button>新建商机</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>新建商机</DialogTitle>
        <DialogDescription>新商机进入需求确认阶段，仅保留在当前看板。</DialogDescription>
      </DialogHeader>
      <form onSubmit={event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        onCreate(String(data.get('title')).trim(), Number(data.get('amount')))
        setOpen(false)
      }}>
        <div className="lab-stack lab-form">
          <label className="lab-field">商机名称
            <Input required name="title" maxLength={40} pattern=".*\S.*" autoComplete="off" placeholder="如传感器校准台…" />
          </label>
          <label className="lab-field">预计金额（万元）
            <Input required name="amount" type="number" min={1} max={99999} step={1} placeholder="如 36…" />
          </label>
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">取消</Button></DialogClose>
          <Button type="submit">创建商机</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function activity(item: Opportunity): TimelineItem[] {
  const events: TimelineItem[] = [
    { id: 'brief', actor: item.team, role: '项目组', status: 'comment', time: '06-02 09:30',
      detail: `已登记「${item.title}」需求，预计金额 ${item.amount} 万元。` },
  ]
  if (item.stage !== 'lead') {
    events.unshift({ id: 'scope', actor: '方案组', role: '技术审核', status: 'approved', time: '06-03 14:20',
      detail: '已确认技术范围与验收标准，转交销售组报价。' })
  }
  if (item.stage === 'review' || item.stage === 'won') {
    const signed = item.stage === 'won'
    events.unshift({ id: 'terms', actor: '商务组', role: '合同审核', status: signed ? 'approved' : 'pending',
      time: '06-05 10:15', detail: signed ? '已核准合同条款并完成签约。' : '待核对交付周期与分期付款条款。' })
  }
  return events
}

export function Pipeline() {
  const [items, setItems] = React.useState(initial)
  const [selectedId, setSelectedId] = React.useState<string | null>(() =>
    new URLSearchParams(location.search).get('drawer') === 'open'
      ? initial.find(item => item.stage === 'review')?.code ?? null : null)
  const selected = items.find(item => item.code === selectedId)
  const current = stages.find(stage => stage.id === selected?.stage)

  function closeDrawer() {
    setSelectedId(null)
    const url = new URL(location.href)
    if (url.searchParams.get('drawer') === 'open') {
      url.searchParams.delete('drawer')
      history.replaceState(history.state, '', url)
    }
  }

  function move(item: Opportunity, stage: string) {
    setItems(items => items.map(entry => entry.code === item.code ? { ...entry, stage } : entry))
  }

  return <>
    <PageHeader title="销售商机看板" eyebrow="样例 B · 工业仪器"
      description={`共 ${items.length} 项商机，预计总额 ${total(items)}`}
      primaryAction={<CreateOpportunity onCreate={(title, amount) =>
        setItems(items => [
          { code: `OP-${201 + items.length}`, title, amount, stage: 'lead', team: '待分配' },
          ...items,
        ])} />} />
    <StageKanbanBoard items={items} getItemId={item => item.code} getColumnId={item => item.stage}
      columns={stages.map(stage => ({
        ...stage, summaryText: total(items.filter(item => item.stage === stage.id)),
      }))}
      getCardProps={item => ({
        title: item.title, code: item.code, owner: item.team,
        metric: `${item.amount} 万元`, metricLabel: '预计金额',
      })}
      selectedId={selectedId} onSelectItem={item => setSelectedId(item.code)}
      onMoveItem={move} moveNextLabel="推进阶段" />
    {selected && current &&
      <DetailDrawer open onOpenChange={open => { if (!open) closeDrawer() }}
        title={selected.title} code={selected.code} description={`${selected.team} · 预计 ${selected.amount} 万元`}
        status={<StatusPill tone={current.tone}>{current.title}</StatusPill>}>
        <div className="lab-stack">
          <StageStepper steps={stages.map(({ id, title, description }) => ({ id, label: title, description }))}
            currentStepId={selected.stage} onSelectStep={id => move(selected, id)} />
          <RelatedRecordsSection title="关联单据" items={[
            { id: 'brief', code: selected.code + '-01', title: '需求确认单', meta: selected.team,
              status: selected.stage === 'lead' ? '待确认' : '已确认' },
            { id: 'offer', code: selected.code + '-02', title: '项目报价单', meta: `${selected.amount} 万元`,
              status: selected.stage === 'won' ? '已归档' : selected.stage === 'review' ? '评审中' : '草稿' },
          ]} />
          <section className="lab-activity">
            <h3>审批与跟进记录</h3>
            <TimelineList label="审批与跟进记录" items={activity(selected)} />
          </section>
        </div>
      </DetailDrawer>}
  </>
}
