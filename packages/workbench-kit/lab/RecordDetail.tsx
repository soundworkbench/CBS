import * as React from 'react'
import { SceneBar, SceneState, useSave, useShowcase } from './Sample'
import { StatusPill } from '../src/patterns'
import {
  ActivityComposer, AudioSummaryCard, type ActivityEntry, AttachmentList, PropertyGrid, RecordDetailLayout,
  RelatedRecordsSection, RelativeAgeIndicator, TimelineList, type AttachmentItem, type RecordCardProps,
  type TimelineItem,
} from '../src/records'

const stages = [
  { id: 'lead', title: '需求确认', tone: 'neutral' },
  { id: 'proposal', title: '方案报价', tone: 'info' },
  { id: 'review', title: '商务评审', tone: 'warn' },
  { id: 'won', title: '已签约', tone: 'ok' },
] as const

interface DetailRecord extends Pick<RecordCardProps, 'account' | 'metaStrip' | 'nextActivity'> {
  code: string
  title: string
  stage: typeof stages[number]['id']
  amount: number
  team: string
  attachments?: AttachmentItem[]
}

const sampleRecords: DetailRecord[] = [
  {
    code: 'OP-205', title: '高温炉红外监测', stage: 'review', amount: 52, team: '热工组',
    account: '焰谱戊号热工仪器厂',
    metaStrip: { contact: '项目戊', closeDate: '06-17', closeStatus: 'dueSoon', daysInStage: 7 },
    nextActivity: { label: '下午确认供电日期并更新排期' },
  },
  {
    code: 'OP-201', title: '光学检测线扩容', stage: 'lead', amount: 42, team: '光学组',
    account: '棱镜甲号光学仪器厂',
    metaStrip: { contact: '工艺甲', closeDate: '07-18', daysInStage: 3 },
    nextActivity: { label: '周四核对产线节拍与检测精度' },
  },
]

// A record that has just been created, for the empty state of the detail.
const blank: DetailRecord = { code: 'OP-209', title: '新建记录', stage: 'lead', amount: 0, team: '待分配' }

type Interaction = TimelineItem & { kind: ActivityEntry['kind'] | '字段变更' }

const furnaceHistory: Interaction[] = [
  { id: 'follow', kind: '跟进记录', actor: '销售组', status: 'comment', time: '06-14 16:20',
    detail: '已发送双通道红外测温方案，附炉壁开孔图和探头冷却要求。' },
  { id: 'blocker', kind: '跨部门卡点', actor: '交付组', role: '跨部门卡点', status: 'rejected', time: '06-05 14:30',
    detail: '原定进场日期早于供电日期。请热工组调整安装和试运行计划。' },
  { id: 'amount', kind: '字段变更', actor: '商务组', role: '字段变更', status: 'info', time: '06-04 11:10',
    detail: '报价新增水冷护套，预计金额从 48 万元调整为 52 万元。' },
]

function activity(item: DetailRecord): TimelineItem[] {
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

function formatAmount(amount: number) {
  return amount.toLocaleString('zh-CN') + ' 万元'
}

export function RecordDetailSample() {
  const { scene, open, getParam } = useShowcase()
  const save = useSave()
  const [entries, setEntries] = React.useState<Record<string, Interaction[]>>({})
  const [filter, setFilter] = React.useState('全部')
  const [completed, setCompleted] = React.useState<Record<string, boolean>>({})

  const item = scene === 'empty'
    ? blank
    : sampleRecords.find(entry => entry.code === getParam('record')) ?? sampleRecords[0]!
  const stage = stages.find(entry => entry.id === item.stage)!
  const furnace = item.code === 'OP-205'

  const events: Interaction[] = item.code === blank.code ? [] : activity(item).map(event => ({ ...event, kind: '跟进记录' }))
  if (furnace) {
    events.push({
      id: 'call', kind: '通话纪要', actor: '热工组', role: '客户通话', status: 'info', time: '06-15 10:40',
      detail: <AudioSummaryCard durationSeconds={258}
        points={['客户确认现场预计 6 月 24 日通电，安装须在通电测试后进行。', '双方确认采用双通道红外探头，冷却水接口尺寸待复核。']}
        actions={[
          { id: 'schedule', label: '下午复核安装窗口', checked: !!completed.schedule },
          { id: 'drawing', label: '发送探头接口图', checked: !!completed.drawing },
        ]}
        onActionChange={(id, checked) => setCompleted(previous => ({ ...previous, [id]: checked }))} />,
    }, ...furnaceHistory)
  }

  const history = [...(entries[item.code] ?? []), ...events.sort((a, b) => b.time.localeCompare(a.time))]
  const { contact, closeDate, daysInStage } = item.metaStrip ?? {}
  const tabs = ['全部', '跟进记录', '通话纪要', '任务', '字段变更', '跨部门卡点'].map(label => {
    const filtered = history.filter(event => label === '全部' || event.kind === label)
    return {
      id: label, label, count: filtered.length,
      content: filtered.length ? <TimelineList items={filtered} label={label + '活动'} />
        : <p className="lab-note">暂无{label}</p>,
    }
  })

  return <>
    <SceneBar />
    <SceneState name="记录">
      <RecordDetailLayout key={item.code} code={item.code} title={item.title} subtitle={item.account}
        onBack={() => open('collection', { params: { view: 'board' } })} backLabel="返回数据视图" metric={formatAmount(item.amount)}
        status={<StatusPill tone={stage.tone}>{stage.title}</StatusPill>}
        properties={[{ id: 'base', title: '基础属性', content: <PropertyGrid columns={1} items={[
          { label: '负责小组', value: item.team },
          { label: '联系人', value: contact },
          { label: item.stage === 'won' ? '签约日期' : '预计签约', value: closeDate, tabular: true },
          { label: '当前阶段', value: daysInStage != null && <RelativeAgeIndicator days={daysInStage}
            tone={daysInStage >= 14 ? 'warn' : 'neutral'} /> },
          { label: '下次跟进', value: item.nextActivity?.label, emptyText: '未安排跟进' },
        ]} /> }]}
        tabs={tabs} activeTab={filter} onTabChange={setFilter}
        composer={<ActivityComposer actor={item.team} onSubmit={async entry => {
          await save()
          setEntries(prev => ({ ...prev, [item.code]: [entry, ...(prev[item.code] ?? [])] }))
          setFilter('全部')
        }} />}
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
            id: 'offer', code: item.code + '-02', title: '项目报价单', meta: formatAmount(item.amount),
            status: item.stage === 'won' ? '已归档' : item.stage === 'review' ? '评审中' : '草稿',
          }]} />
          {!!item.attachments?.length && <AttachmentList items={item.attachments} />}
        </>} />
    </SceneState>
  </>
}
