import * as React from 'react'
import { LabQuery, SampleHeader } from './Sample'
import { Button, DetailDrawer, Input, StatusPill, Textarea } from '../src/patterns'
import {
  AttachmentList, FormField, FormSection, FormSummaryAlert, PropertyGrid, RecordDetailLayout,
  RelatedRecordsSection, RelativeAgeIndicator, SignoffChecklist, StageKanbanBoard,
  StageStepper, TimelineList, type AttachmentItem, type FormSummaryError, type RecordCardProps,
  type SignoffChecklistItem, type TimelineItem,
} from '../src/records'
import { AlertTriangle, MessageSquarePlus, Pencil } from '../src/shared-icons'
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

interface Opportunity extends Pick<RecordCardProps, 'account' | 'accountBadge' | 'starred' | 'alerts' | 'metaStrip' | 'nextActivity'> {
  code: string
  title: string
  stage: string
  amount: number
  team: string
  attachments?: AttachmentItem[]
}

const initial: Opportunity[] = [
  {
    code: 'OP-201', title: '光学检测线扩容', stage: 'lead', amount: 42, team: '光学组',
    account: '棱镜甲号光学仪器厂', accountBadge: { label: '新客户', tone: 'info' }, starred: true,
    metaStrip: { contact: '工艺甲', closeDate: '07-18', daysInStage: 3 },
    nextActivity: { label: '周四核对产线节拍与检测精度' },
  },
  {
    code: 'OP-202', title: '计量室温控改造', stage: 'lead', amount: 18, team: '热工组',
    account: '恒温乙号计量仪器厂', alerts: [{ label: '滞留' }],
    metaStrip: { contact: '计量乙', closeDate: '06-12', closeStatus: 'overdue', daysInStage: 14 },
    nextActivity: { missing: true },
  },
  {
    code: 'OP-203', title: '电机耐久测试平台', stage: 'proposal', amount: 86, team: '传感组',
    account: '矩轴丙号试验设备厂', starred: true,
    metaStrip: { contact: '试验丙', closeDate: '06-30', daysInStage: 6 },
    nextActivity: { label: '明早发送双工位报价单' },
  },
  {
    code: 'OP-204', title: '多轴振动采集系统', stage: 'proposal', amount: 34, team: '信号组',
    account: '谐波丁号测控仪器厂', alerts: [{ label: '跨部门卡点', tone: 'danger' }],
    metaStrip: { contact: '研发丁', closeDate: '06-16', closeStatus: 'dueSoon', daysInStage: 9 },
    nextActivity: { label: '今天与采购组核实探头交期' },
  },
  {
    code: 'OP-205', title: '高温炉红外监测', stage: 'review', amount: 52, team: '热工组',
    account: '焰谱戊号热工仪器厂', starred: true, alerts: [{ label: '交付计划待改' }],
    metaStrip: { contact: '项目戊', closeDate: '06-17', closeStatus: 'dueSoon', daysInStage: 7 },
    nextActivity: { label: '下午确认供电日期并更新排期' },
  },
  {
    code: 'OP-206', title: '精密装配位移检测', stage: 'review', amount: 28, team: '传感组',
    account: '微距己号精密量具厂',
    metaStrip: { contact: '质量己', closeDate: '06-26', daysInStage: 2 },
    nextActivity: { label: '周五复核尾款验收条款' },
  },
  {
    code: 'OP-207', title: '光谱仪批量交付', stage: 'won', amount: 76, team: '光学组',
    account: '分光庚号分析仪器厂', accountBadge: { label: '复购', tone: 'ok' }, starred: true,
    metaStrip: { contact: '采购庚', closeDate: '06-10', daysInStage: 5 },
    nextActivity: { label: '明天交接首批设备清单' },
  },
  {
    code: 'OP-208', title: '信号源年度校准', stage: 'won', amount: 16, team: '信号组',
    account: '频标辛号电子仪器厂',
    metaStrip: { contact: '校准辛', closeDate: '06-08', daysInStage: 7 },
    nextActivity: { label: '周三回访校准报告使用情况' },
  },
]

function total(items: Opportunity[], percent = 100) {
  const amount = items.reduce((sum, item) => sum + item.amount, 0)
  return (amount * percent / 100).toLocaleString('zh-CN') + ' 万元'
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
      detail: `已登记「${item.title}」需求，预计金额 ${item.code === 'OP-205' ? 48 : item.amount} 万元。` },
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

function ReviewSignoff({ checks, setChecks }: {
  checks: SignoffChecklistItem[]
  setChecks: React.Dispatch<React.SetStateAction<SignoffChecklistItem[]>>
}) {
  return <div data-lab-section="signoff">
    <SignoffChecklist title="商务与技术评审签核" description="OP-205 · 高温炉红外监测"
      items={checks} onStatusChange={(id, status) => {
        setChecks(items => items.map(item => item.id === id
          ? { ...item, status, note: undefined, signedAt: undefined }
          : item))
      }} />
  </div>
}

const quickActions = [
  { label: '记跟进', kind: '跟进记录', icon: MessageSquarePlus },
  { label: '记通话', kind: '通话纪要', icon: Pencil },
  { label: '提卡点', kind: '跨部门卡点', icon: AlertTriangle },
] as const
type EntryKind = typeof quickActions[number]['kind']
type Interaction = TimelineItem & { kind: EntryKind | '字段变更' }

const furnaceHistory: Interaction[] = [
  { id: 'call', kind: '通话纪要', actor: '热工组', role: '通话纪要', status: 'info', time: '06-15 10:40',
    detail: '项目戊确认现场预计 6 月 24 日通电。双方约定下午复核安装窗口。' },
  { id: 'follow', kind: '跟进记录', actor: '销售组', status: 'comment', time: '06-14 16:20',
    detail: '已发送双通道红外测温方案，附炉壁开孔图和探头冷却要求。' },
  { id: 'blocker', kind: '跨部门卡点', actor: '交付组', role: '跨部门卡点', status: 'rejected', time: '06-05 14:30',
    detail: '原定进场日期早于供电日期。请热工组调整安装和试运行计划。' },
  { id: 'amount', kind: '字段变更', actor: '商务组', role: '字段变更', status: 'info', time: '06-04 11:10',
    detail: '报价新增水冷护套，预计金额从 48 万元调整为 52 万元。' },
]

function OpportunityDetail({ item, stage, entries, onAdd, onBack }: {
  item: Opportunity
  stage: typeof stages[number]
  entries: Interaction[]
  onAdd(entry: Interaction): void
  onBack(): void
}) {
  const [filter, setFilter] = React.useState('全部')
  const [kind, setKind] = React.useState<EntryKind>('跟进记录')
  const [draft, setDraft] = React.useState('')
  const editor = React.useRef<HTMLTextAreaElement>(null)
  const furnace = item.code === 'OP-205'
  const events: Interaction[] = activity(item).map(event => ({ ...event, kind: '跟进记录' }))
  if (furnace) events.push(...furnaceHistory)
  const history = [...entries, ...events.sort((a, b) => b.time.localeCompare(a.time))]
  const { contact, closeDate, daysInStage } = item.metaStrip ?? {}
  const tabs = ['全部', '跟进记录', '通话纪要', '字段变更', '跨部门卡点'].map(label => {
    const filtered = history.filter(event => label === '全部' || event.kind === label)
    return {
      id: label, label, count: filtered.length,
      content: filtered.length ? <TimelineList items={filtered} label={label + '活动'} />
        : <p className="lab-note">暂无{label}</p>,
    }
  })

  return <RecordDetailLayout code={item.code} title={item.title} subtitle={item.account}
    onBack={onBack} backLabel="返回看板" metric={total([item])}
    status={<StatusPill tone={stage.tone}>{stage.title}</StatusPill>}
    actions={quickActions.map(({ label, kind: next, icon: Icon }) =>
      <Button key={next} variant="outline" size="sm" aria-pressed={kind === next}
        onClick={() => { setKind(next); editor.current?.focus() }}>
        <Icon size={14} aria-hidden />{label}
      </Button>)}
    properties={[{ id: 'base', title: '基础属性', content: <PropertyGrid columns={1} items={[
      { label: '负责小组', value: item.team },
      { label: '联系人', value: contact },
      { label: item.stage === 'won' ? '签约日期' : '预计签约', value: closeDate, tabular: true },
      { label: '当前阶段', value: daysInStage != null && <RelativeAgeIndicator days={daysInStage}
        tone={daysInStage >= 14 ? 'warn' : 'neutral'} /> },
      { label: '下次跟进', value: item.nextActivity?.label, emptyText: '未安排跟进' },
    ]} /> }]}
    tabs={tabs} activeTab={filter} onTabChange={setFilter}
    composer={<form className="lab-entry" onSubmit={event => {
      event.preventDefault()
      if (!draft.trim()) return
      onAdd({ id: `entry-${entries.length}`, kind, role: kind, actor: item.team,
        status: kind === '跟进记录' ? 'comment' : 'info', detail: draft.trim(),
        time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) })
      setDraft('')
      setFilter('全部')
    }}>
      <Textarea ref={editor} name="activity" autoComplete="off" aria-label={kind} rows={2}
        maxLength={500} value={draft} onChange={event => setDraft(event.target.value)}
        placeholder={`为${item.code} 添加${kind}…`} />
      <Button size="sm" type="submit" disabled={!draft.trim()}>保存{kind}</Button>
    </form>}
    alertCount={furnace ? 1 : 0}
    related={<>
      {furnace && <details open className="lab-payment">
        <summary>逾期回款提醒 · 逾期 5 天</summary>
        <p>上期测温探头订单尚有 <strong>6.8 万元</strong> 未到账。请在本次签约前核对收款记录。</p>
      </details>}
      <RelatedRecordsSection title="关联客户" items={item.account
        ? [{ id: 'account', title: item.account, meta: item.team }] : []} />
      <RelatedRecordsSection title="联系人" items={contact
        ? [{ id: 'contact', title: contact, meta: furnace ? '现场安装协调' : item.account }] : []} />
      <RelatedRecordsSection title="报价单" items={[{
        id: 'offer', code: item.code + '-02', title: '项目报价单', meta: total([item]),
        status: item.stage === 'won' ? '已归档' : item.stage === 'review' ? '评审中' : '草稿',
      }]} />
      {!!item.attachments?.length && <AttachmentList items={item.attachments} />}
    </>} />
}

export function Pipeline() {
  const lab = React.useContext(LabQuery)
  const [items, setItems] = React.useState(initial)
  const [checks, setChecks] = React.useState(reviewItems)
  const [entries, setEntries] = React.useState<Record<string, Interaction[]>>({})
  const [expanded, setExpanded] = React.useState(() => lab?.get('detail') === '3col')
  const [selectedId, setSelectedId] = React.useState<string | null>(() => {
    if (expanded) return initial.find(item => item.code === lab?.get('record'))?.code ?? 'OP-205'
    if (lab?.get('modal') === 'open' || lab?.get('drawer') !== 'open') return null
    return initial.find(item => item.stage === 'review')?.code ?? null
  })
  const selected = items.find(item => item.code === selectedId)
  const current = stages.find(stage => stage.id === selected?.stage)

  function closeDrawer() {
    setSelectedId(null)
    if (expanded) {
      setExpanded(false)
      lab?.set('detail', null)
      lab?.set('record', null)
    }
    if (lab?.get('drawer') === 'open') lab.set('drawer', null)
  }

  function move(item: Opportunity, stage: string) {
    if (item.stage === stage) return
    setItems(items => items.map(entry => entry.code === item.code ? {
      ...entry, stage, alerts: undefined, nextActivity: { missing: true },
      metaStrip: {
        ...entry.metaStrip, daysInStage: 0,
        closeStatus: stage === 'won' ? undefined : entry.metaStrip?.closeStatus,
      },
    } : entry))
  }

  if (expanded && selected && current) {
    return <OpportunityDetail key={selected.code} item={selected} stage={current}
      entries={entries[selected.code] ?? []} onBack={closeDrawer}
      onAdd={event => setEntries(prev => ({
        ...prev, [selected.code]: [event, ...(prev[selected.code] ?? [])],
      }))} />
  }

  return <>
    <SampleHeader title="销售商机看板" eyebrow="样例 B · 工业仪器"
      description={`共 ${items.length} 项商机，预计总额 ${total(items)}`}
      primaryAction={<CreateOpportunity onCreate={(title, amount, attachments) =>
        setItems(items => [
          { code: `OP-${201 + items.length}`, title, amount, attachments, stage: 'lead', team: '待分配',
            metaStrip: { daysInStage: 0 }, nextActivity: { missing: true } },
          ...items,
        ])} />} />
    <StageKanbanBoard items={items} getItemId={item => item.code} getColumnId={item => item.stage}
      revealCardActionsOnHover
      columns={stages.map(stage => {
        const entries = items.filter(item => item.stage === stage.id)
        return {
          ...stage, summaryText: total(entries),
          secondarySummaryText: `加权 ${total(entries, stage.progressPercent)}`,
        }
      })}
      getCardProps={item => ({
        title: item.title, code: item.code, owner: item.team,
        account: item.account, accountBadge: item.accountBadge, starred: item.starred, alerts: item.alerts,
        metaStrip: item.metaStrip, nextActivity: item.nextActivity,
        metric: `${item.amount} 万元`, metricLabel: '预计金额',
      })}
      selectedId={selectedId} onSelectItem={item => setSelectedId(item.code)}
      onMoveItem={move} moveNextLabel="推进阶段" />
    <ReviewSignoff checks={checks} setChecks={setChecks} />
    {selected && current &&
      <DetailDrawer open onOpenChange={open => { if (!open) closeDrawer() }}
        fullDetailLabel="展开三栏详情" onOpenFullDetail={() => {
          setExpanded(true)
          lab?.set('drawer', null)
          lab?.set('detail', '3col')
          lab?.set('record', selected.code)
        }}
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
          {!!selected.attachments?.length && <FormSection title="商机附件">
            <AttachmentList items={selected.attachments} />
          </FormSection>}
          <section className="lab-activity">
            <h3>审批与跟进记录</h3>
            <TimelineList label="审批与跟进记录" items={[...(entries[selected.code] ?? []), ...activity(selected)]} />
          </section>
        </div>
      </DetailDrawer>}
  </>
}
