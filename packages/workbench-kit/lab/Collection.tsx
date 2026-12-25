import * as React from 'react'
import { Choice, SampleHeader, useShowcase } from './Sample'
import { CatalogSample } from './Catalog'
import { Button, CellCode, Input, StatusPill, VisualThumbnailGrid } from '../src/patterns'
import { Folder, Star } from 'lucide-react'
import { thumbnails } from './instruments'
import type { CollectionRouteView } from './navigation'
import {
  CollectionView, FieldDiffList, InlineStatusSelect, PropertyGrid, RelatedRecordsSection, RelativeAgeIndicator,
  type CollectionCellValueChangedEvent, type CollectionColumnOption, type CollectionDisplayMode,
  type CollectionSortOption, type CollectionViewPreset, type GanttDependency, type GanttItem,
  type HierarchyTreeColumn, type HierarchyTreeNode,
} from '../src/records'
import { CommentThread, MentionComposer, type CommentItem } from '../src/collaboration-primitives'

const tones = { 进行中: 'info', 待评审: 'warn', 已完成: 'ok', 已暂停: 'danger' } as const
const ganttTones = { 进行中: 'info', 待评审: 'warning', 已完成: 'success', 已暂停: 'danger' } as const

interface Project {
  code: string
  title: string
  team: string
  owner: string
  milestone: string
  target: string
  start: string
  due: string
  progress: number
  budget: number
  headcount: number
  previous: { target: string; due: string }
  daysInStatus?: number
  status: keyof typeof tones
  diffStatus?: 'added' | 'changed'
  revision?: string
  isGroup?: boolean
  childCount?: number
}

const projects: Project[] = [
  { code: 'RD-101', title: '激光测距模块', team: '光学组', owner: '林清', milestone: '样机验证', target: '量程 50 m',
    start: '2026-05-06', due: '06-03', progress: 82, budget: 42, headcount: 6, status: '进行中',
    previous: { target: '量程 30 m', due: '06-01' } },
  { code: 'RD-102', title: '微压差变送器', team: '传感组', owner: '陈默', milestone: '方案评审', target: '分辨率 1 Pa',
    start: '2026-05-10', due: '06-04', progress: 45, budget: 18, headcount: 4, status: '待评审',
    previous: { target: '分辨率 2 Pa', due: '06-02' } },
  { code: 'RD-103', title: '多通道振动分析仪', team: '信号组', owner: '工艺甲', milestone: '整机联调', target: '同步采集 16 路',
    start: '2026-05-08', due: '06-06', progress: 70, budget: 86, headcount: 8, status: '进行中',
    diffStatus: 'changed', revision: '通道数由 8 路升级为 16 路，预算同步调整',
    previous: { target: '同步采集 8 路', due: '06-04' } },
  { code: 'RD-104', title: '便携式光功率计', team: '光学组', owner: '陈默', milestone: '试产验收', target: '波长 850 nm',
    start: '2026-05-18', due: '06-08', progress: 100, budget: 34, headcount: 5, status: '已完成',
    previous: { target: '波长 808 nm', due: '06-05' } },
  { code: 'RD-105', title: '恒温校准槽', team: '热工组', owner: '林清', milestone: '温控标定', target: '波动度 ±0.02 °C',
    start: '2026-05-14', due: '06-12', progress: 35, budget: 52, headcount: 4, status: '已暂停', daysInStatus: 9,
    previous: { target: '波动度 ±0.05 °C', due: '06-10' } },
  { code: 'RD-106', title: '扭矩测试台', team: '传感组', owner: '陈默', milestone: '样机验证', target: '额定扭矩 200 N·m',
    start: '2026-05-22', due: '06-15', progress: 64, budget: 28, headcount: 6, status: '进行中',
    previous: { target: '额定扭矩 150 N·m', due: '06-12' } },
  { code: 'RD-107', title: '宽带阻抗分析仪', team: '信号组', owner: '工艺甲', milestone: '设计冻结', target: '带宽 20 MHz',
    start: '2026-05-25', due: '06-17', progress: 40, budget: 76, headcount: 5, status: '待评审',
    previous: { target: '带宽 10 MHz', due: '06-15' } },
  { code: 'RD-108', title: '红外测温探头', team: '热工组', owner: '计量乙', milestone: '试产验收', target: '上限 800 °C',
    start: '2026-05-20', due: '06-20', progress: 100, budget: 16, headcount: 3, status: '已完成',
    previous: { target: '上限 600 °C', due: '06-18' } },
  { code: 'RD-109', title: '精密位移传感器', team: '传感组', owner: '林清', milestone: '精度标定', target: '分辨率 2 μm',
    start: '2026-05-28', due: '06-23', progress: 55, budget: 48, headcount: 4, status: '进行中',
    previous: { target: '分辨率 5 μm', due: '06-22' } },
  { code: 'RD-110', title: '光谱采集终端', team: '光学组', owner: '计量乙', milestone: '方案评审', target: '采样率 2 kHz',
    start: '2026-06-05', due: '06-26', progress: 25, budget: 30, headcount: 5, status: '待评审',
    diffStatus: 'added', revision: '本期新增高速光谱采集立项',
    previous: { target: '采样率 1 kHz', due: '06-25' } },
]

const teamOrder = [
  { id: '光学组', title: '光学组', subtitle: '光路与测距' },
  { id: '传感组', title: '传感组', subtitle: '力与微压传感' },
  { id: '信号组', title: '信号组', subtitle: '采集与分析' },
  { id: '热工组', title: '热工组', subtitle: '温控与红外' },
  { id: '声学组', title: '声学组', subtitle: '预研规划中' },
] as const

const projectDependencies: GanttDependency[] = [
  { fromId: 'RD-101', toId: 'RD-104', lagDays: 1 },
  { fromId: 'RD-102', toId: 'RD-106', lagDays: 2 },
  { fromId: 'RD-103', toId: 'RD-107', lagDays: 1 },
  { fromId: 'RD-104', toId: 'RD-110', lagDays: 2 },
]

const boardStages = [
  { id: '待评审', title: '待评审', description: '待方案评审', tone: 'warn', progressPercent: 25 },
  { id: '进行中', title: '进行中', description: '研发推进中', tone: 'info', progressPercent: 60 },
  { id: '已暂停', title: '已暂停', description: '待排除风险', tone: 'danger', progressPercent: 40 },
  { id: '已完成', title: '已完成', description: '已验收归档', tone: 'ok', progressPercent: 100 },
] as const

const statusOptions = (Object.keys(tones) as Project['status'][]).map(value => ({
  value, label: value, tone: tones[value],
}))

const amount = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format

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
  if (item.isGroup) {
    return <PropertyGrid title="分组概况" items={[
      { label: '研发分组', value: item.title },
      { label: '包含项目', value: `${item.childCount ?? 0} 项`, tabular: true },
      { label: '总预算', value: `${amount(item.budget)} 万元`, tabular: true },
      { label: '总投入', value: `${item.headcount} 人`, tabular: true },
    ]} />
  }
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
      { label: '预算', value: `${amount(item.budget)} 万元`, tabular: true },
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

const sortOptions: CollectionSortOption<Project>[] = [
  { key: 'due', label: '计划日期' },
  { key: 'budget', label: '预算' },
  { key: 'title', label: '项目名称' },
  { key: 'owner', label: '负责人' },
]

const layouts = [{ key: 'ledger', label: '常规台账' }, { key: 'catalog', label: '带左侧目录' }] as const
type LayoutKey = typeof layouts[number]['key']

const routeViewToMode = (view: CollectionRouteView): CollectionDisplayMode =>
  view === 'card' ? 'cards' : view === 'tree' || view === 'board' || view === 'gantt' ? view : 'list'

const modeToRouteView = (mode: CollectionDisplayMode): string | null =>
  mode === 'list' ? null : mode === 'cards' ? 'card' : mode

function buildTreeNodes(records: readonly Project[]): HierarchyTreeNode<Project>[] {
  if (records.length === 0) return []
  return teamOrder.map(team => {
    const children = records.filter(item => item.team === team.id)
    const budget = children.reduce((sum, item) => sum + item.budget, 0)
    const headcount = children.reduce((sum, item) => sum + item.headcount, 0)
    const groupProject: Project = {
      code: `TEAM-${team.id}`, title: team.title, team: team.id, owner: '', milestone: '', target: team.subtitle,
      start: '2026-05-01', due: '06-30', progress: 0, budget, headcount, status: '进行中',
      previous: { target: '', due: '' }, isGroup: true, childCount: children.length,
    }
    return {
      id: groupProject.code,
      title: team.title,
      subtitle: team.subtitle,
      thumbnail: <Folder size={17} />,
      data: groupProject,
      children: children.map(item => ({
        id: item.code,
        title: item.title,
        subtitle: item.code,
        diffStatus: item.diffStatus,
        data: item,
      })),
    }
  })
}

export function CollectionSample() {
  const { scene, retry, getParam, setParam } = useShowcase()
  const rawView = getParam('view')
  const rawPage = getParam('page')
  const rawSection = getParam('section')
  const rawFocus = getParam('focus')
  const routeView: CollectionRouteView =
    rawView === 'catalog' || rawPage === 'catalog' || rawSection === 'catalog' ? 'catalog'
      : rawView === 'tree' || rawPage === 'tree' || rawSection === 'tree' ? 'tree'
        : rawView === 'board' || rawPage === 'board' || rawSection === 'board' || rawPage === 'sample-b' ? 'board'
          : rawView === 'gantt' || rawPage === 'gantt' || rawSection === 'gantt' || rawFocus === 'gantt' ? 'gantt'
            : rawView === 'card' ? 'card'
              : 'list'

  const urlLayout: LayoutKey = routeView === 'catalog' ? 'catalog' : 'ledger'
  const urlMode: CollectionDisplayMode = routeViewToMode(routeView)

  const [layout, setLayout] = React.useState<LayoutKey>(urlLayout)
  const [displayMode, setDisplayMode] = React.useState<CollectionDisplayMode>(urlMode)

  React.useEffect(() => {
    setLayout(urlLayout)
    if (urlLayout === 'ledger') setDisplayMode(urlMode)
  }, [urlLayout, urlMode])

  const [records, setRecords] = React.useState(scene === 'normal' || scene === 'draft' ? projects : [])
  const [following, setFollowing] = React.useState(new Set<string>())
  const [activeId, setActiveId] = React.useState<string | null>(() =>
    urlLayout === 'ledger' && (scene === 'draft' || getParam('drawer') === 'open') ? projects[0]!.code : null)
  const [draft, setDraft] = React.useState<string | null>(() =>
    urlLayout === 'ledger' && scene === 'draft' ? '量程 80 m' : null)
  const [discussions, setDiscussions] = React.useState<Record<string, Discussion>>({})

  // The drawer has already asked about an unsaved draft by now.
  function openProject(id: string | null, edit = scene === 'draft') {
    setDraft(edit ? records.find(record => record.code === id)?.target ?? null : null)
    setActiveId(id)
    if (id === null && getParam('drawer') === 'open') setParam('drawer', null)
  }

  function updateStatus(code: string, status: Project['status']) {
    setRecords(current => current.map(record => record.code === code
      ? { ...record, status, daysInStatus: undefined, progress: status === '已完成' ? 100 : record.progress }
      : record))
  }

  function handleCellValueChanged({ item, columnKey, newValue }: CollectionCellValueChangedEvent<Project>) {
    if (item.code === '__summary__' || item.isGroup) return
    if (columnKey === 'status' && typeof newValue === 'string' && newValue in tones) {
      updateStatus(item.code, newValue as Project['status'])
      return
    }
    if (columnKey === 'budget') {
      if (newValue == null || newValue === '') return
      const nextBudget = typeof newValue === 'number' ? newValue : Number(newValue)
      if (!Number.isFinite(nextBudget) || nextBudget < 0) return
      setRecords(current => current.map(record => record.code === item.code
        ? { ...record, budget: nextBudget }
        : record))
      return
    }
    if (columnKey === 'target' && typeof newValue === 'string' && newValue.trim()) {
      const nextTarget = newValue.trim()
      setRecords(current => current.map(record => record.code === item.code
        ? { ...record, previous: { ...record.previous, target: record.target }, target: nextTarget }
        : record))
    }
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
    {
      key: 'title',
      label: '项目名称',
      primary: true,
      pinned: 'left',
      filter: 'text',
      getValue: item => item.title,
      render: item => item.code === '__summary__' ? (
        <span className="sw-cv-grid-summary-label">{item.title}</span>
      ) : (
        <>
          {item.title}
          {following.has(item.code) && <Star className="lab-star" size={14} role="img" aria-label="已关注" />}
        </>
      ),
    },
    {
      key: 'code',
      label: '编号',
      width: 108,
      filter: 'text',
      getValue: item => (item.code === '__summary__' ? '' : item.code),
      render: item => (item.code === '__summary__' ? null : <CellCode>{item.code}</CellCode>),
    },
    {
      key: 'status',
      label: '状态',
      filter: 'text',
      editable: item => !item.isGroup && item.code !== '__summary__',
      cellEditor: 'select',
      cellEditorOptions: statusOptions.map(option => option.value),
      getValue: item => (item.code === '__summary__' ? '' : item.status),
      render: item => item.code === '__summary__' ? null : (
        <InlineStatusSelect label={`修改${item.title}状态`} options={statusOptions} value={item.status}
          onValueChange={status => updateStatus(item.code, status)} />
      ),
    },
    { key: 'owner', label: '负责人', filter: 'text', getValue: item => item.owner },
    { key: 'team', label: '分组', filter: 'text', getValue: item => item.team },
    { key: 'milestone', label: '里程碑', defaultHidden: true, filter: 'text', getValue: item => item.milestone },
    {
      key: 'target',
      label: '关键指标',
      filter: 'text',
      editable: item => !item.isGroup && item.code !== '__summary__',
      cellEditor: 'text',
      getValue: item => item.target,
    },
    {
      key: 'budget',
      label: '预算（万元）',
      align: 'right',
      filter: 'number',
      editable: item => !item.isGroup && item.code !== '__summary__',
      cellEditor: 'number',
      getValue: item => item.budget,
      render: item => amount(item.budget),
    },
    {
      key: 'due',
      label: '计划日期',
      filter: 'date',
      getValue: item => (item.code === '__summary__' || !item.due ? '' : `2026-${item.due}`),
      render: item => (item.code === '__summary__' ? null : <Schedule item={item} />),
    },
  ]

  const pinnedBottomRows = React.useMemo<Project[]>(() => {
    if (records.length === 0) return []
    const totalBudget = records.reduce((sum, item) => sum + item.budget, 0)
    const totalHeadcount = records.reduce((sum, item) => sum + item.headcount, 0)
    return [{
      code: '__summary__',
      title: `合计（${records.length} 项）`,
      team: '',
      owner: '',
      milestone: '',
      target: `总投入 ${totalHeadcount} 人`,
      start: '',
      due: '',
      progress: 0,
      budget: totalBudget,
      headcount: totalHeadcount,
      status: '进行中',
      previous: { target: '', due: '' },
      isGroup: true,
    }]
  }, [records])

  const treeColumns: HierarchyTreeColumn<Project>[] = [
    { key: 'status', label: '状态', render: item => item.isGroup ? null : statusPill(item) },
    { key: 'owner', label: '负责人', render: item => item.isGroup ? null : item.owner },
    { key: 'budget', label: '预算（万元）', value: item => item.isGroup ? undefined : item.budget, aggregate: 'sum', format: amount },
    { key: 'headcount', label: '投入（人）', value: item => item.isGroup ? undefined : item.headcount, aggregate: 'sum' },
    { key: 'due', label: '计划日期', render: item => item.isGroup ? null : <Schedule item={item} /> },
  ]

  const treeNodes = React.useMemo(() => buildTreeNodes(records), [records])

  const ganttItems: GanttItem[] = React.useMemo(() => records.map(item => ({
    id: item.code,
    groupId: item.team,
    code: item.code,
    title: item.title,
    owner: item.owner,
    start: item.start,
    end: `2026-${item.due}`,
    progress: item.progress,
    tone: ganttTones[item.status],
    statusLabel: item.status,
    summary: item.target,
  })), [records])

  const ganttGroups = React.useMemo(() =>
    teamOrder.filter(team => team.id !== '声学组').map(({ id, title, subtitle }) => ({ id, title, subtitle })),
  [])

  return <>
    <SampleHeader title="数据视图"
      description={layout === 'catalog'
        ? '左侧分类目录与右侧数据共用一个版面。搜索时目录显示各分类的命中数，选中细类后出现该类专属的参数筛选。示例为虚构的零件。'
        : '默认使用 AG Grid Community v37，支持列头筛选、列筛选行、列显隐与冻结、导出 CSV、双击改状态/预算实时重算吸底汇总，并与卡片、树表、看板、甘特图无缝切换。'}
      actions={<div className="lab-row">
        <Choice label="形态" items={layouts} value={layout} onChange={next => {
          setActiveId(null)
          setDraft(null)
          setLayout(next)
          if (next === 'catalog') {
            setParam('view', 'catalog')
            setParam('drawer', null)
          } else {
            setDisplayMode('list')
            setParam('view', null)
            setParam('category', null)
            setParam('record', null)
          }
        }} />
      </div>} />
    {layout === 'catalog' ? <CatalogSample embedded /> : <CollectionView<Project> className="lab-ledger" label="项目" items={records} getItemId={item => item.code}
      loading={scene === 'loading'} loadingMessage="正在读取项目…"
      error={scene === 'error' && '项目读取失败，请重试。'} onRetry={retry}
      views={views} sortOptions={sortOptions} columns={columns}
      pinnedBottomRowData={pinnedBottomRows}
      onCellValueChanged={handleCellValueChanged}
      searchPlaceholder="搜索编号、名称、状态或负责人…"
      searchMode="allWords"
      getSearchText={item => [item.code, item.title, item.status, item.owner, item.team, item.milestone].join(' ')}
      modes={['list', 'cards', 'tree', 'board', 'gantt']}
      displayMode={displayMode}
      onDisplayModeChange={mode => {
        setDisplayMode(mode)
        setParam('view', modeToRouteView(mode))
      }}
      pageSize={8} activeId={activeId} onActiveIdChange={id => openProject(id)}
      bulkActions={(items, clear) => <>
        <Button variant="ghost" size="sm" onClick={() => { follow(items, true); clear() }}>关注</Button>
        <Button variant="ghost" size="sm" onClick={() => { follow(items, false); clear() }}>取消关注</Button>
      </>}
      getCardProps={item => ({
        title: item.title,
        code: item.code,
        owner: item.owner,
        account: item.team,
        metric: `${amount(item.budget)} 万元`,
        metricLabel: '预算',
        alerts: item.daysInStatus != null ? [{ label: `滞留 ${item.daysInStatus} 天`, tone: 'warn' }] : undefined,
        metaStrip: { contact: item.milestone, closeDate: item.due, daysInStage: item.daysInStatus },
      })}
      tree={{
        nodes: treeNodes,
        columns: treeColumns,
        'aria-label': '研发项目树表',
        firstColumnLabel: '分组与项目',
        showModeToggle: true,
        showEmptyFilter: true,
        showCounts: true,
      }}
      board={{
        getColumnId: item => item.status,
        revealCardActionsOnHover: true,
        moveNextLabel: '推进状态',
        onMoveItem: (item, nextStage) => updateStatus(item.code, nextStage as Project['status']),
        columns: boardStages.map(stage => {
          const entries = records.filter(item => item.status === stage.id)
          const sum = entries.reduce((acc, item) => acc + item.budget, 0)
          return {
            ...stage,
            summaryText: `${amount(sum)} 万元`,
          }
        }),
      }}
      gantt={{
        title: '研发项目排期',
        description: '按研发分组排布项目周期与依赖，开启「关键路径」定位关键环节',
        rangeStart: '2026-05-01',
        rangeEnd: '2026-07-05',
        today: '2026-06-04',
        groups: ganttGroups,
        items: ganttItems,
        dependencies: ganttItems.length ? projectDependencies : [],
      }}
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
          description: item.revision,
          status: item.isGroup ? undefined : statusPill(item),
          dirty: !item.isGroup && draft !== null && draft.trim() !== item.target,
          footer: item.isGroup ? undefined : (
            <MentionComposer
              rows={1}
              candidates={colleagues}
              value={discussion.draft}
              onChange={value => setDiscussions(current => ({
                ...current,
                [item.code]: { ...(current[item.code] ?? initialDiscussion(item)), draft: value },
              }))}
              onSubmit={({ content, mentions }) => setDiscussions(current => {
                const prev = current[item.code] ?? initialDiscussion(item)
                return {
                  ...current,
                  [item.code]: {
                    draft: '',
                    comments: [...prev.comments, {
                      id: `post-${prev.comments.length}`,
                      authorId: 'qa',
                      authorName: '陈默',
                      createdAt: Date.now(),
                      content,
                      mentions,
                    }],
                  },
                }
              })}
            />
          ),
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
