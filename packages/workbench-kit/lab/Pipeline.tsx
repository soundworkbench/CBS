import * as React from 'react'
import { LabQuery, SampleHeader } from './Sample'
import { Button, DetailDrawer, Input, StatusPill } from '../src/patterns'
import {
  AttachmentList, FormField, FormSection, FormSummaryAlert, RelatedRecordsSection, SignoffChecklist, StageKanbanBoard,
  StageStepper, TimelineList, type AttachmentItem, type FormSummaryError, type RecordCardProps,
  type SignoffChecklistItem, type TimelineItem,
} from '../src/records'
import { AttachmentEditor } from './AttachmentEditor'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader,
  DialogTitle, DialogTrigger,
} from '../src/ui/dialog'

const stages = [
  { id: 'lead', title: '需求确认', description: '核对范围', tone: 'neutral', progressPercent: 20 },
  { id: 'proposal', title: '方案报价', description: '确认预算', tone: 'info', progressPercent: 40 },
  { id: 'review', title: '商务评审', description: '审核条款', tone: 'warn', progressPercent: 70 },
  { id: 'won', title: '已签约', description: '归档合同', tone: 'ok', progressPercent: 100 },
] as const

interface Opportunity {
  code: string
  title: string
  stage: string
  amount: number
  team: string
  owner?: string
  account?: string
  badge?: string
  starred?: boolean
  contact?: string
  closeDate?: string
  closeTone?: 'warn' | 'danger'
  stageDays: number
  blocked?: boolean
  followUp?: string
  attachments?: AttachmentItem[]
}

// Fixed June 23 snapshot, shared by the lab and embedded showcase.
const initial: Opportunity[] = [
  { code: 'OP-201', title: '光学检测线扩容', stage: 'lead', amount: 42, team: '光学组', owner: '林顾问',
    account: '星河精密制造', badge: '集团', starred: true, contact: '周工', closeDate: '07/18',
    stageDays: 3, followUp: '今天 14:00 核对镜头参数' },
  { code: 'OP-202', title: '计量室温控改造', stage: 'lead', amount: 18, team: '热工组', owner: '许顾问',
    account: '海川计量科技', contact: '陆主任', closeDate: '07/25', stageDays: 6 },
  { code: 'OP-203', title: '电机耐久测试平台', stage: 'proposal', amount: 86, team: '传感组', owner: '唐顾问',
    account: '云岫动力试验', badge: 'KA', starred: true, contact: '顾工', closeDate: '07/10',
    stageDays: 8, followUp: '明天 10:30 复核工装报价' },
  { code: 'OP-204', title: '多轴振动采集系统', stage: 'proposal', amount: 34, team: '信号组', owner: '沈顾问',
    account: '澄峰振动技术', contact: '乔工', closeDate: '07/02',
    stageDays: 4, followUp: '06/25 送测采集模块' },
  { code: 'OP-205', title: '高温炉红外监测', stage: 'review', amount: 52, team: '热工组', owner: '许顾问',
    account: '霁原热工装备', starred: true, contact: '叶经理', closeDate: '06/20', closeTone: 'danger',
    stageDays: 18, blocked: true, followUp: '今天 10:00 协调交付排期' },
  { code: 'OP-206', title: '精密装配位移检测', stage: 'review', amount: 28, team: '传感组', owner: '唐顾问',
    account: '栖岳精密装配', contact: '贺工', closeDate: '06/24', closeTone: 'warn',
    stageDays: 5, followUp: '今天 16:30 确认尾款条款' },
  { code: 'OP-207', title: '光谱仪批量交付', stage: 'won', amount: 76, team: '光学组', owner: '林顾问',
    account: '映浦光谱检测', badge: 'KA', contact: '穆主任', closeDate: '06/17',
    stageDays: 6, followUp: '06/26 确认首批到货' },
  { code: 'OP-208', title: '信号源年度校准', stage: 'won', amount: 16, team: '信号组', owner: '沈顾问',
    account: '青屿测控仪器', contact: '罗工', closeDate: '06/21',
    stageDays: 2, followUp: '06/28 发送校准证书' },
]

function money(amount: number) {
  return amount.toLocaleString('zh-CN') + ' 万元'
}

function opportunityCard(item: Opportunity): RecordCardProps {
  const tone = item.stage === 'won' ? undefined : item.closeTone
  const deadline = tone === 'danger' ? '逾期 ' : tone === 'warn' ? '临期 ' : ''
  const stalled = item.stage !== 'won' && item.stageDays >= 14
  return {
    title: item.title, metric: money(item.amount),
    account: item.account ?? '待关联客户', accountBadge: item.badge, starred: item.starred,
    alerts: [
      ...(stalled ? [{ label: `滞留 ${item.stageDays} 天`, tone: 'warn' as const }] : []),
      ...(item.blocked ? [{ label: '跨部门卡点', tone: 'danger' as const }] : []),
    ],
    metaStrip: [
      { icon: 'contact', label: item.contact ?? '待补充' },
      { icon: 'calendar', label: deadline + (item.closeDate ?? '待定'), tone },
      { icon: 'clock', label: `${item.stageDays} 天`, tone: stalled ? 'warn' : 'neutral' },
    ],
    owner: item.owner ? `${item.owner} · ${item.team}` : item.team,
    nextActivity: { label: item.followUp, missing: !item.followUp },
  }
}

type CreateHandler = (title: string, amount: number, attachments: AttachmentItem[]) => void

function OpportunityForm({ sample, onCreate }: { sample: boolean; onCreate: CreateHandler }) {
  const titleId = React.useId()
  const amountId = React.useId()
  const [title, setTitle] = React.useState(sample ? '光学测量系统升级' : '')
  const [amount, setAmount] = React.useState('')
  const [submitted, setSubmitted] = React.useState(sample)
  const [attachments, setAttachments] = React.useState<AttachmentItem[]>(sample ? [
    { id: 'brief', name: '测量系统需求书.pdf', size: 1258291 },
    { id: 'quote', name: '设备报价明细.xlsx', size: 98304 },
  ] : [])
  const value = Number(amount)
  const errors: Array<FormSummaryError & { id: string }> = []
  if (!title.trim()) errors.push({ id: titleId, label: '商机名称', message: '请输入商机名称' })
  if (!Number.isInteger(value) || value < 1 || value > 99999) {
    errors.push({ id: amountId, label: '预计金额', message: '请输入 1 至 99999 之间的整数' })
  }
  const visible = submitted ? errors : []

  return <form noValidate onSubmit={event => {
    event.preventDefault()
    setSubmitted(true)
    if (errors[0]) {
      document.getElementById(errors[0].id)?.focus()
      return
    }
    onCreate(title.trim(), value, attachments)
  }}>
    <div className="lab-stack lab-form">
      <FormSummaryAlert errors={visible} />
      <FormSection title="基本信息" columns={2}>
        <FormField label="商机名称" htmlFor={titleId} required error={visible.find(e => e.id === titleId)?.message}>
          <Input name="title" maxLength={40} autoComplete="off" placeholder="如传感器校准台…"
            value={title} onChange={event => setTitle(event.target.value)} />
        </FormField>
        <FormField label="预计金额（万元）" htmlFor={amountId} required error={visible.find(e => e.id === amountId)?.message}>
          <Input name="amount" type="number" inputMode="numeric" autoComplete="off" min={1} max={99999} step={1}
            placeholder="如 36…" value={amount} onChange={event => setAmount(event.target.value)} />
        </FormField>
      </FormSection>
      <FormSection title="商机附件" description="附件仅在当前页面预览，不会上传。">
        <AttachmentEditor items={attachments} onChange={setAttachments} />
      </FormSection>
    </div>
    <DialogFooter>
      <DialogClose asChild><Button variant="outline">取消</Button></DialogClose>
      <Button type="submit">创建商机</Button>
    </DialogFooter>
  </form>
}

function CreateOpportunity({ onCreate }: { onCreate: CreateHandler }) {
  const lab = React.useContext(LabQuery)
  const [sample, setSample] = React.useState(() => lab?.get('modal') === 'open')
  const [open, setOpen] = React.useState(sample)

  function changeOpen(next: boolean) {
    setOpen(next)
    if (!next && sample) {
      setSample(false)
      lab?.set('modal', null)
    }
  }

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button>新建商机</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>新建商机</DialogTitle>
        <DialogDescription>新商机进入需求确认阶段，仅保留在当前看板。</DialogDescription>
      </DialogHeader>
      <OpportunityForm sample={sample} onCreate={(...args) => {
        onCreate(...args)
        changeOpen(false)
      }} />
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

const reviewItems: SignoffChecklistItem[] = [
  { id: 'scope', code: 'TR-01', label: '测量范围', requirement: '覆盖高温区间与最高采样频率',
    status: 'passed', owner: '技术组', signedAt: '06-05 09:20' },
  { id: 'accuracy', code: 'TR-02', label: '验收精度', requirement: '核对校准报告与允许误差',
    status: 'passed', owner: '质量组', signedAt: '06-05 10:15' },
  { id: 'schedule', code: 'BR-01', label: '交付计划', requirement: '明确安装和试运行日期',
    status: 'rejected', owner: '交付组', signedAt: '06-05 14:30', note: '安装日期早于现场供电日期，请调整进场时间。' },
  { id: 'payment', code: 'BR-02', label: '付款条件', requirement: '确认尾款比例与验收节点',
    status: 'pending', owner: '商务组' },
]

function ReviewSignoff() {
  const [checks, setChecks] = React.useState(reviewItems)
  return <div data-lab-section="signoff">
    <SignoffChecklist title="商务与技术评审签核" description="OP-205 · 高温炉红外监测"
      items={checks} onStatusChange={(id, status) => {
        setChecks(items => items.map(item => item.id === id
          ? { ...item, status, note: undefined, signedAt: undefined }
          : item))
      }} />
  </div>
}

export function Pipeline() {
  const lab = React.useContext(LabQuery)
  const [items, setItems] = React.useState(initial)
  const [selectedId, setSelectedId] = React.useState<string | null>(() => {
    if (lab?.get('modal') === 'open' || lab?.get('drawer') !== 'open') return null
    return initial.find(item => item.stage === 'review')?.code ?? null
  })
  const selected = items.find(item => item.code === selectedId)
  const current = stages.find(stage => stage.id === selected?.stage)
  const columns = stages.map(stage => {
    const amount = items.filter(item => item.stage === stage.id).reduce((sum, item) => sum + item.amount, 0)
    const weighted = amount * stage.progressPercent / 100
    return {
      ...stage, amount, weighted, summaryText: money(amount),
      secondarySummaryText: `${stage.progressPercent}% · 加权 ${money(weighted)}`,
    }
  })
  const total = columns.reduce((sum, column) => sum + column.amount, 0)
  const forecast = columns.reduce((sum, column) => sum + column.weighted, 0)

  function closeDrawer() {
    setSelectedId(null)
    if (lab?.get('drawer') === 'open') lab.set('drawer', null)
  }

  function move(item: Opportunity, stage: string) {
    if (stage === item.stage) return
    setItems(items => items.map(entry => entry.code === item.code
      ? { ...entry, stage, stageDays: 0, blocked: false }
      : entry))
  }

  return <>
    <SampleHeader title="销售商机看板" eyebrow="样例 B · 工业仪器 · 6 月 23 日"
      description={`共 ${items.length} 项商机 · 预计总额 ${money(total)} · 加权预测 ${money(forecast)}`}
      primaryAction={<CreateOpportunity onCreate={(title, amount, attachments) =>
        setItems(items => [
          { code: `OP-${201 + items.length}`, title, amount, attachments, stage: 'lead', stageDays: 0, team: '待分配' },
          ...items,
        ])} />} />
    <StageKanbanBoard items={items} getItemId={item => item.code} getColumnId={item => item.stage}
      columns={columns} getCardProps={opportunityCard} revealCardActionsOnHover
      selectedId={selectedId} onSelectItem={item => setSelectedId(item.code)}
      onMoveItem={move} moveNextLabel="推进阶段" />
    <ReviewSignoff />
    {selected && current &&
      <DetailDrawer open onOpenChange={open => { if (!open) closeDrawer() }}
        title={selected.title} code={selected.code}
        description={[selected.account, selected.contact, selected.team, `预计 ${money(selected.amount)}`].filter(Boolean).join(' · ')}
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
          {!!selected.attachments?.length && <FormSection title="商机附件">
            <AttachmentList items={selected.attachments} />
          </FormSection>}
          <section className="lab-activity">
            <h3>审批与跟进记录</h3>
            <TimelineList label="审批与跟进记录" items={activity(selected)} />
          </section>
        </div>
      </DetailDrawer>}
  </>
}
