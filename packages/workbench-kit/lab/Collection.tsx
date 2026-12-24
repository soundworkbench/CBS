import * as React from 'react'
import { Choice, SampleHeader, useShowcase } from './Sample'
import { CatalogSample } from './Catalog'
import { Button, CellCode, Input, StatusPill, VisualThumbnailGrid } from '../src/patterns'
import { Star } from 'lucide-react'
import { thumbnails } from './instruments'
import {
  CollectionView, FieldDiffList, InlineStatusSelect, PropertyGrid, RelatedRecordsSection, RelativeAgeIndicator,
  type CollectionColumnOption, type CollectionFilterDef, type CollectionSortOption, type CollectionViewPreset,
} from '../src/records'
import { CommentThread, MentionComposer, type CommentItem } from '../src/collaboration-primitives'

const tones = { 进行中: 'info', 待评审: 'warn', 已完成: 'ok', 已暂停: 'danger' } as const

interface Project {
  code: string
  title: string
  team: string
  owner: string
  milestone: string
  target: string
  due: string
  previous: { target: string; due: string }
  daysInStatus?: number
  status: keyof typeof tones
}

const projects: Project[] = [
  { code: 'RD-101', title: '激光测距模块', team: '光学组', owner: '林清', milestone: '样机验证', target: '量程 50 m', due: '06-03', status: '进行中',
    previous: { target: '量程 30 m', due: '06-01' } },
  { code: 'RD-102', title: '微压差变送器', team: '传感组', owner: '陈默', milestone: '方案评审', target: '分辨率 1 Pa', due: '06-04', status: '待评审',
    previous: { target: '分辨率 2 Pa', due: '06-02' } },
  { code: 'RD-103', title: '多通道振动分析仪', team: '信号组', owner: '工艺甲', milestone: '整机联调', target: '同步采集 16 路', due: '06-06', status: '进行中',
    previous: { target: '同步采集 8 路', due: '06-04' } },
  { code: 'RD-104', title: '便携式光功率计', team: '光学组', owner: '陈默', milestone: '试产验收', target: '波长 850 nm', due: '06-08', status: '已完成',
    previous: { target: '波长 808 nm', due: '06-05' } },
  { code: 'RD-105', title: '恒温校准槽', team: '热工组', owner: '林清', milestone: '温控标定', target: '波动度 ±0.02 °C', due: '06-12', status: '已暂停', daysInStatus: 9,
    previous: { target: '波动度 ±0.05 °C', due: '06-10' } },
  { code: 'RD-106', title: '扭矩测试台', team: '传感组', owner: '陈默', milestone: '样机验证', target: '额定扭矩 200 N·m', due: '06-15', status: '进行中',
    previous: { target: '额定扭矩 150 N·m', due: '06-12' } },
  { code: 'RD-107', title: '宽带阻抗分析仪', team: '信号组', owner: '工艺甲', milestone: '设计冻结', target: '带宽 20 MHz', due: '06-17', status: '待评审',
    previous: { target: '带宽 10 MHz', due: '06-15' } },
  { code: 'RD-108', title: '红外测温探头', team: '热工组', owner: '计量乙', milestone: '试产验收', target: '上限 800 °C', due: '06-20', status: '已完成',
    previous: { target: '上限 600 °C', due: '06-18' } },
  { code: 'RD-109', title: '精密位移传感器', team: '传感组', owner: '林清', milestone: '精度标定', target: '分辨率 2 μm', due: '06-23', status: '进行中',
    previous: { target: '分辨率 5 μm', due: '06-22' } },
  { code: 'RD-110', title: '光谱采集终端', team: '光学组', owner: '计量乙', milestone: '方案评审', target: '采样率 2 kHz', due: '06-26', status: '待评审',
    previous: { target: '采样率 1 kHz', due: '06-25' } },
]

const statusOptions = (Object.keys(tones) as Project['status'][]).map(value => ({
  value, label: value, tone: tones[value],
}))

// All dates belong to the same fictional June snapshot, taken on the 4th.
const daysLeft = (item: Project) => Number(item.due.slice(3)) - 4
const overdue = (item: Project) => item.status !== '已完成' && daysLeft(item) < 0

function Schedule({ item }: { item: Project }) {
  return <div className="lab-schedule">
    <time dateTime={`2026-${item.due}`}>2026-{item.due}</time>
    {item.daysInStatus != null ? <RelativeAgeIndicator days={item.daysInStatus} tone="warn" />
      : item.status !== '已完成' && <RelativeAgeIndicator mode="due" days={daysLeft(item)} />}
  </div>
}

function statusPill({ status }: Project) {
  return <StatusPill tone={tones[status]}>{status}</StatusPill>
}

const me = '陈默'
const colleagues = [
  { id: 'lead', name: '林清', role: '项目负责人' },
  { id: 'qa', name: '陈默', role: '验证工程师' },
]

interface Discussion {
  draft: string
  comments: CommentItem[]
}

function initialDiscussion(item: Project): Discussion {
  return { draft: '', comments: [
    { id: 'request', authorId: 'lead', authorName: '林清', authorRole: '项目负责人',
      content: `@陈默 请按新指标「${item.target}」更新验证方案。`, mentions: ['qa'], createdAt: '2026-05-29T10:20:00' },
    { id: 'response', authorId: 'qa', authorName: '陈默',
      replyTo: { id: 'request', authorName: '林清' }, content: `方案已更新，计划 ${item.due} 完成复核。`,
      createdAt: '2026-05-29T10:35:00' },
  ] }
}

function ProjectDetail({ item, discussion, target, onTargetChange, onSave }: {
  /** The unsaved metric, or null when it is not being edited. */
  target: string | null
  onTargetChange: (target: string) => void
  onSave: (target: string) => void
  item: Project
  discussion: Discussion
}) {
  const { comments } = discussion
  return <div className="lab-stack">
    {target !== null && <form className="lab-row" onSubmit={event => {
      event.preventDefault()
      if (target.trim()) onSave(target.trim())
    }}>
      <label className="lab-field">关键指标
        <Input name="target" autoComplete="off" required maxLength={60} value={target}
          onChange={event => onTargetChange(event.target.value)} />
      </label>
      <Button type="submit" disabled={!target.trim()}>保存指标</Button>
    </form>}
    <PropertyGrid title="项目属性" items={[
      { label: '项目编号', value: item.code, mono: true, copyText: item.code },
      { label: '研发小组', value: item.team },
      { label: '负责人', value: item.owner },
      { label: '里程碑', value: item.milestone },
      { label: '计划日期', value: `2026-${item.due}`, tabular: true },
    ]} />
    <RelatedRecordsSection title="关联单据" items={[
      { id: 'spec', code: `${item.code}-01`, title: '研发任务书', meta: item.team, status: { label: '已确认', tone: 'ok' } },
      { id: 'review', code: `${item.code}-02`, title: item.milestone + '记录', meta: item.target, status: statusPill(item) },
    ]} />
    <FieldDiffList title="字段变更" actor="林清" timestamp="2026-05-29 10:15" entries={[
      { field: '关键指标', before: item.previous.target, after: item.target },
      { field: '计划日期', before: `2026-${item.previous.due}`, after: `2026-${item.due}` },
    ]} />
    <section className="lab-activity">
      <h3>协作评论</h3>
      <CommentThread comments={comments} defaultOrder="asc" currentUserId="qa" timeDisplay="absolute" />
    </section>
  </div>
}

const views: CollectionViewPreset<Project>[] = [
  { id: 'all', label: '全部' },
  { id: 'mine', label: '我负责的', matches: item => item.owner === me },
  { id: 'risk', label: '逾期与风险', matches: item => overdue(item) || item.status === '已暂停' },
]

const filters: CollectionFilterDef<Project>[] = [
  { key: 'status', label: '状态', options: statusOptions.map(({ value, label }) => ({ value, label })) },
  { key: 'owner', label: '负责人', searchable: true },
  { key: 'team', label: '分组' },
  { key: 'due', label: '到期情况', options: ['已逾期', '7 天内到期', '7 天后到期'].map(value => ({ value, label: value })),
    getValue: item => item.status === '已完成' ? null
      : overdue(item) ? '已逾期' : daysLeft(item) <= 7 ? '7 天内到期' : '7 天后到期' },
  { key: 'milestone', label: '里程碑' },
  { key: 'date', label: '计划日期', type: 'date', getValue: item => `2026-${item.due}` },
]

const sortOptions: CollectionSortOption<Project>[] = [
  { key: 'due', label: '计划日期' },
  { key: 'title', label: '项目名称' },
  { key: 'owner', label: '负责人' },
]

const layouts = [{ key: 'ledger', label: '常规台账' }, { key: 'catalog', label: '带左侧目录' }] as const
type LayoutKey = typeof layouts[number]['key']

export function CollectionSample() {
  const { scene, retry, getParam, setParam } = useShowcase()
  const urlLayout: LayoutKey =
    getParam('view') === 'catalog' || getParam('page') === 'catalog' || getParam('section') === 'catalog'
      ? 'catalog'
      : 'ledger'
  const [layout, setLayout] = React.useState<LayoutKey>(urlLayout)
  React.useEffect(() => {
    setLayout(urlLayout)
  }, [urlLayout])
  const [records, setRecords] = React.useState(scene === 'normal' || scene === 'draft' ? projects : [])
  const [following, setFollowing] = React.useState(new Set<string>())
  const [activeId, setActiveId] = React.useState<string | null>(() =>
    scene === 'draft' || getParam('drawer') === 'open' ? projects[0]!.code : null)
  const [draft, setDraft] = React.useState<string | null>(() => scene === 'draft' ? '量程 80 m' : null)
  const [discussions, setDiscussions] = React.useState<Record<string, Discussion>>({})

  // The drawer has already asked about an unsaved draft by now.
  function openProject(id: string | null, edit = scene === 'draft') {
    setDraft(edit ? records.find(record => record.code === id)?.target ?? null : null)
    setActiveId(id)
    if (id === null && getParam('drawer') === 'open') setParam('drawer', null)
  }

  function follow(items: Project[], enable: boolean) {
    const next = new Set(following)
    for (const { code } of items) {
      if (enable) next.add(code)
      else next.delete(code)
    }
    setFollowing(next)
  }

  const columns: CollectionColumnOption<Project>[] = [
    { key: 'title', label: '项目名称', primary: true, render: item => <>
      {item.title}
      {following.has(item.code) && <Star className="lab-star" size={14} role="img" aria-label="已关注" />}
    </> },
    { key: 'code', label: '编号', render: item => <CellCode>{item.code}</CellCode> },
    { key: 'status', label: '状态', render: item =>
      <InlineStatusSelect label={`修改${item.title}状态`} options={statusOptions} value={item.status}
        onValueChange={status => setRecords(current => current.map(record => record.code === item.code
          ? { ...record, status, daysInStatus: undefined } : record))} /> },
    { key: 'owner', label: '负责人' },
    { key: 'team', label: '分组' },
    { key: 'milestone', label: '里程碑', defaultHidden: true },
    { key: 'target', label: '关键指标' },
    { key: 'due', label: '计划日期', render: item => <Schedule item={item} /> },
  ]

  return <>
    <SampleHeader title="数据集合"
      description={layout === 'catalog'
        ? '左侧分类目录与右侧数据共用一个版面。搜索时目录显示各分类的命中数，选中细类后出现该类专属的参数筛选。示例为虚构的零件。'
        : '一份配置接入场景视图、筛选、排序、列显隐、批量操作和详情抽屉。示例为虚构的研发项目，日期截至 2026 年 6 月 4 日。'}
      actions={<Choice label="形态" items={layouts} value={layout} onChange={next => {
        setLayout(next)
        if (next === 'catalog') {
          setParam('view', 'catalog')
          setParam('drawer', null)
        } else {
          setParam('view', null)
          setParam('category', null)
          setParam('record', null)
        }
      }} />} />
    {layout === 'catalog' ? <CatalogSample embedded /> : <CollectionView<Project> className="lab-ledger" label="项目" items={records} getItemId={item => item.code}
      loading={scene === 'loading'} loadingMessage="正在读取项目…"
      error={scene === 'error' && '项目读取失败，请重试。'} onRetry={retry}
      views={views} filters={filters} sortOptions={sortOptions} columns={columns}
      searchPlaceholder="搜索编号、名称或负责人…"
      getSearchText={item => [item.code, item.title, item.owner, item.team].join(' ')}
      modes={['list', 'cards']} defaultDisplayMode={getParam('view') === 'card' ? 'cards' : 'list'}
      onDisplayModeChange={mode => setParam('view', mode === 'cards' ? 'card' : null)}
      pageSize={8} activeId={activeId} onActiveIdChange={id => openProject(id)}
      bulkActions={(items, clear) => <>
        <Button variant="ghost" size="sm" onClick={() => { follow(items, true); clear() }}>关注</Button>
        <Button variant="ghost" size="sm" onClick={() => { follow(items, false); clear() }}>取消关注</Button>
      </>}
      renderers={{ cards: items =>
        <VisualThumbnailGrid className="lab-catalog" aria-label="项目卡片" aspectRatio="16/10"
          statusPlacement="media-corner" hideDuplicateSubtitle onSelect={asset => openProject(asset.id)}
          items={items.map(item => ({
            id: item.code, title: `${item.code} ${item.title}`, subtitle: item.code,
            assetKind: 'image', thumbnailUrl: thumbnails[item.code], selected: item.code === activeId,
            statusLabel: item.status, statusTone: tones[item.status],
            metaFields: [{ label: item.owner, value: item.target }],
            summaryBadges: [{ label: '已关注', count: following.has(item.code) ? 1 : 0 }],
            actions: <Button size="sm" variant="ghost" aria-label={`编辑${item.title}`}
              onClick={() => openProject(item.code, true)}>编辑</Button>,
          }))} /> }}
      getDetailProps={item => {
        const discussion = discussions[item.code] ?? initialDiscussion(item)
        return {
          title: item.title,
          status: statusPill(item),
          dirty: draft !== null && draft.trim() !== item.target,
          footer: <MentionComposer candidates={colleagues} value={discussion.draft}
            onChange={value => setDiscussions(current => ({
              ...current,
              [item.code]: { ...(current[item.code] ?? initialDiscussion(item)), draft: value },
            }))}
            onSubmit={({ content, mentions }) => setDiscussions(current => {
              const latest = current[item.code] ?? initialDiscussion(item)
              return {
                ...current,
                [item.code]: {
                  draft: '',
                  comments: [...latest.comments, {
                    id: `post-${latest.comments.length}`, authorId: 'qa', authorName: '陈默', createdAt: Date.now(), content, mentions,
                  }],
                },
              }
            })} />,
        }
      }}
      renderDetail={item =>
        <ProjectDetail key={item.code} item={item} discussion={discussions[item.code] ?? initialDiscussion(item)}
          target={draft} onTargetChange={setDraft}
          onSave={target => {
            setRecords(current => current.map(record => record.code === item.code
              ? { ...record, previous: { ...record.previous, target: record.target }, target } : record))
            setDraft(null)
          }} />}
    />}
  </>
}
