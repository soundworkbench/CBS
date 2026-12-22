import * as React from 'react'
import { LabQuery, SampleHeader } from './Sample'
import { CatalogTree } from './CatalogTree'
import {
  Badge, Button, Checkbox, Input, Select, StatusPill, Table, TableBody, TableCell,
  TableHead, TableHeader, TableRow, VisualThumbnailGrid, WorkbenchPagination, ViewModeToggle, type ViewMode,
} from '../src/patterns'
import { ChevronRight } from '../src/shared-icons'
import { Star } from 'lucide-react'
import { thumbnails } from './instruments'
import {
  BulkActionBar, FieldDiffList, FilterBar, InlineStatusSelect, PropertyGrid, RecordCollectionView,
  RelatedRecordsSection, RelativeAgeIndicator, SavedViewsBar, type SavedViewsBarProps,
} from '../src/records'
import { CommentThread, MentionComposer, type CommentItem } from '../src/collaboration-primitives'

const tones = { 进行中: 'info', 待评审: 'warn', 已完成: 'ok', 已暂停: 'danger' } as const

interface Project {
  code: string
  title: string
  team: string
  milestone: string
  target: string
  due: string
  previous: { target: string; due: string }
  daysInStatus?: number
  status: keyof typeof tones
}

const projects: Project[] = [
  { code: 'RD-101', title: '激光测距模块', team: '光学组', milestone: '样机验证', target: '量程 50 m', due: '06-03', status: '进行中',
    previous: { target: '量程 30 m', due: '06-01' } },
  { code: 'RD-102', title: '微压差变送器', team: '传感组', milestone: '方案评审', target: '分辨率 1 Pa', due: '06-04', status: '待评审',
    previous: { target: '分辨率 2 Pa', due: '06-02' } },
  { code: 'RD-103', title: '多通道振动分析仪', team: '信号组', milestone: '整机联调', target: '同步采集 16 路', due: '06-06', status: '进行中',
    previous: { target: '同步采集 8 路', due: '06-04' } },
  { code: 'RD-104', title: '便携式光功率计', team: '光学组', milestone: '试产验收', target: '波长 850 nm', due: '06-08', status: '已完成',
    previous: { target: '波长 808 nm', due: '06-05' } },
  { code: 'RD-105', title: '恒温校准槽', team: '热工组', milestone: '温控标定', target: '波动度 ±0.02 °C', due: '06-12', status: '已暂停', daysInStatus: 9,
    previous: { target: '波动度 ±0.05 °C', due: '06-10' } },
  { code: 'RD-106', title: '扭矩测试台', team: '传感组', milestone: '样机验证', target: '额定扭矩 200 N·m', due: '06-15', status: '进行中',
    previous: { target: '额定扭矩 150 N·m', due: '06-12' } },
  { code: 'RD-107', title: '宽带阻抗分析仪', team: '信号组', milestone: '设计冻结', target: '带宽 20 MHz', due: '06-17', status: '待评审',
    previous: { target: '带宽 10 MHz', due: '06-15' } },
  { code: 'RD-108', title: '红外测温探头', team: '热工组', milestone: '试产验收', target: '上限 800 °C', due: '06-20', status: '已完成',
    previous: { target: '上限 600 °C', due: '06-18' } },
  { code: 'RD-109', title: '精密位移传感器', team: '传感组', milestone: '精度标定', target: '分辨率 2 μm', due: '06-23', status: '进行中',
    previous: { target: '分辨率 5 μm', due: '06-22' } },
  { code: 'RD-110', title: '光谱采集终端', team: '光学组', milestone: '方案评审', target: '采样率 2 kHz', due: '06-26', status: '待评审',
    previous: { target: '采样率 1 kHz', due: '06-25' } },
]

const statusOptions = (Object.keys(tones) as Project['status'][]).map(value => ({
  value, label: value, tone: tones[value],
}))

// All dates belong to the same fictional June snapshot.
function Schedule({ item }: { item: Project }) {
  const remaining = Number(item.due.slice(3)) - 4
  return <div className="lab-schedule">
    <time dateTime={`2026-${item.due}`}>2026-{item.due}</time>
    {item.daysInStatus != null ? <RelativeAgeIndicator days={item.daysInStatus} tone="warn" />
      : item.status !== '已完成' && <RelativeAgeIndicator mode="due" days={remaining} />}
  </div>
}

function statusPill({ status }: Project) {
  return <StatusPill tone={tones[status]}>{status}</StatusPill>
}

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

function ProjectDetail({ item, discussion, onChange, onSave }: {
  onSave?: (target: string) => void
  item: Project
  discussion: Discussion
  onChange: (next: Discussion) => void
}) {
  const { draft, comments } = discussion
  const [target, setTarget] = React.useState(item.target)
  return <div className="lab-stack">
    {onSave && <form className="lab-row" onSubmit={event => {
      event.preventDefault()
      if (target.trim()) onSave(target.trim())
    }}>
      <label className="lab-field">关键指标
        <Input name="target" autoComplete="off" required maxLength={60} value={target}
          onChange={event => setTarget(event.target.value)} />
      </label>
      <Button type="submit" disabled={!target.trim()}>保存指标</Button>
    </form>}
    <PropertyGrid title="项目属性" items={[
      { label: '项目编号', value: item.code, mono: true, copyText: item.code },
      { label: '研发小组', value: item.team },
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
      <CommentThread comments={comments} defaultOrder="asc" currentUserId="qa" timeDisplay="absolute"
        footer={<MentionComposer rows={2} candidates={colleagues} value={draft}
          onChange={value => onChange({ ...discussion, draft: value })}
          onSubmit={({ content, mentions }) => onChange({ draft: '', comments: [...comments, {
            id: `post-${comments.length}`, authorId: 'qa', authorName: '陈默', createdAt: Date.now(), content, mentions,
          }] })} />} />
    </section>
  </div>
}

interface ProjectQuery {
  status: string
  search: string
  team: string
}

function filterProjects(records: Project[], { status, search, team }: ProjectQuery) {
  const query = search.trim().toLowerCase()
  return records.filter(item => {
    const risk = item.status === '已暂停' || (item.status !== '已完成' && item.due < '06-04')
    return (!team || item.team === team) &&
      (!status || (status === '风险预警' ? risk : item.status === status)) &&
      [item.code, item.title, item.team].some(field => field.toLowerCase().includes(query))
  })
}

const pageSize = 8

export function Ledger({ initialView = 'list' }: { initialView?: ViewMode }) {
  const lab = React.useContext(LabQuery)
  const [catalog, setCatalog] = React.useState(() => lab?.get('view') === 'tree')
  const [view, setView] = React.useState<ViewMode>(() =>
    lab?.get('view') === 'card' ? 'grid' : initialView)
  const [offset, setOffset] = React.useState(0)
  const [editing, setEditing] = React.useState(false)
  const [records, setRecords] = React.useState(projects)
  const [selectedId, setSelectedId] = React.useState<string | null>(() =>
    lab?.get('drawer') === 'open' ? projects[0]!.code : null)
  const [discussions, setDiscussions] = React.useState<Record<string, Discussion>>({})

  function selectProject(id: string | null) {
    setEditing(false)
    setSelectedId(id)
    if (id === null && lab?.get('drawer') === 'open') lab.set('drawer', null)
  }

  const [search, setSearch] = React.useState('')
  const [status, setStatus] = React.useState('')
  const [team, setTeam] = React.useState('')
  const [checked, setChecked] = React.useState<string[]>([])
  const [following, setFollowing] = React.useState(new Set<string>())
  const [activeId, setActiveId] = React.useState('all')
  const current = { search, team, status }
  const presets: SavedViewsBarProps<ProjectQuery>['presets'] = [
    { id: 'all', label: '全部项目', value: { search, team, status: '' }, isDefault: true },
    ...['进行中', '风险预警', '已完成', '待评审', '已暂停'].map(label => ({
      id: label, label, value: { search, team, status: label }, locked: true,
    })),
  ]
  const visible = filterProjects(records, current)
  const page = view === 'grid' ? visible.slice(offset, offset + pageSize) : visible
  const clear = () => { setChecked([]); setOffset(0) }
  function changeView(mode: ViewMode) {
    clear()
    setView(mode)
    lab?.set('view', mode === 'grid' ? 'card' : null)
  }
  const reset = () => { setActiveId('all'); setStatus(''); setTeam(''); setSearch(''); clear() }

  function follow(enable: boolean) {
    const next = new Set(following)
    for (const code of checked) {
      if (enable) next.add(code)
      else next.delete(code)
    }
    setFollowing(next)
    clear()
  }

  if (catalog) return <CatalogTree onBack={() => {
    setCatalog(false)
    lab?.set('view', view === 'grid' ? 'card' : null)
  }} />

  return <>
    <SampleHeader title="仪器研发台账" eyebrow="样例 A · 2026 年 6 月 4 日"
      actions={<Button variant="outline" onClick={() => {
        setCatalog(true)
        lab?.set('view', 'tree')
      }}>产品目录与 BOM</Button>}
      description="打开项目查看关联单据，按 ↑ / ↓ 在筛选结果中切换。"
      badge={<Badge role="status">{visible.length} / {projects.length} 项</Badge>} />
    <SavedViewsBar presets={presets} activeId={activeId} currentValue={current}
      getCount={value => filterProjects(records, value).length}
      onChange={({ id, value }) => {
        setActiveId(id)
        setTeam(value.team)
        setSearch(value.search)
        setStatus(value.status)
        clear()
      }}
      actions={<ViewModeToggle value={view} onChange={changeView} gridLabel="卡片视图" />} />
    <RecordCollectionView showViewToggle={false} items={page} viewMode={view} getItemId={item => item.code}
      selectedId={selectedId} onSelectedIdChange={selectProject} onViewModeChange={changeView}
      filters={<FilterBar searchLabel="搜索项目" placeholder="搜索编号、项目或小组…" search={search}
        onSearchChange={value => { setSearch(value); clear() }}
        filters={<Select label="研发小组" value={team} onValueChange={value => { setTeam(value); clear() }}
          options={[{ value: '', label: '全部小组' },
            ...Array.from(new Set(projects.map(item => item.team)), value => ({ value, label: value }))]} />}
        activeCount={[search, status, team].filter(Boolean).length} onReset={reset} />}
      emptyTitle="没有匹配的项目" emptyAction={<Button variant="link" onClick={reset}>清除筛选</Button>}
      renderList={(items, { selectedId, onSelect }) =>
        <Table aria-label="研发项目" className="lab-ledger">
          <TableHeader><TableRow>
            <TableHead scope="col">
              <Checkbox aria-label="全选当前项目" checked={checked.length === items.length || (checked.length ? 'indeterminate' : false)}
                onCheckedChange={all => setChecked(all ? items.map(item => item.code) : [])} />
            </TableHead>
            {['项目编号', '项目名称', '研发小组', '里程碑', '关键指标', '计划日期', '状态'].map(label =>
              <TableHead key={label} scope="col">{label}</TableHead>)}
          </TableRow></TableHeader>
          <TableBody>
            {items.map(item =>
              <TableRow key={item.code} data-selected={selectedId === item.code || checked.includes(item.code)} onClick={() => onSelect(item)}>
                <TableCell onClick={event => event.stopPropagation()}>
                  <Checkbox aria-label={`选择${item.title}`} checked={checked.includes(item.code)}
                    onCheckedChange={next => setChecked(codes => next
                      ? [...codes, item.code] : codes.filter(code => code !== item.code))} />
                </TableCell>
                <TableCell><code translate="no">{item.code}</code></TableCell>
                <TableCell>
                  <button className="lab-project" type="button" aria-haspopup="dialog"
                    onClick={event => { event.stopPropagation(); onSelect(item) }}>
                    {item.title}<ChevronRight size={14} aria-hidden />
                  </button>
                  {following.has(item.code) && <Star className="lab-star" size={14} role="img" aria-label="已关注" />}
                </TableCell>
                <TableCell>{item.team}</TableCell>
                <TableCell>{item.milestone}</TableCell>
                <TableCell>{item.target}</TableCell>
                <TableCell><Schedule item={item} /></TableCell>
                <TableCell>
                  <InlineStatusSelect label={`修改${item.title}状态`} options={statusOptions} value={item.status}
                    onValueChange={next => {
                      setRecords(current => current.map(record => record.code === item.code
                        ? { ...record, status: next, daysInStatus: undefined } : record))
                      if (status) setChecked(codes => codes.filter(code => code !== item.code))
                    }} />
                </TableCell>
              </TableRow>)}
          </TableBody>
        </Table>}
      renderGrid={(items, { selectedId, onSelect }) =>
        <VisualThumbnailGrid className="lab-catalog" aria-label="仪器目录" aspectRatio="16/10"
          statusPlacement="media-corner" hideDuplicateSubtitle
          onSelect={asset => selectProject(asset.id)}
          items={items.map(item => {
            const available = item.status === '已完成' || item.status === '进行中'
            return {
              id: item.code, title: `${item.code} ${item.title}`, subtitle: item.code,
              assetKind: 'image', thumbnailUrl: thumbnails[item.code], selected: item.code === selectedId,
              statusLabel: available ? '在售' : '试产', statusTone: available ? 'ok' : 'info',
              metaFields: [{ label: item.team, value: item.target }],
              summaryBadges: [{ label: '已关注', count: following.has(item.code) ? 1 : 0 }],
              actions: <Button size="sm" variant="ghost" aria-label={`编辑${item.title}`}
                onClick={() => { onSelect(item); setEditing(true) }}>编辑</Button>,
            }
          })} />}
      getDetailProps={item => ({ title: item.title, status: statusPill(item) })}
      renderDetail={item =>
        <ProjectDetail key={item.code} item={item} discussion={discussions[item.code] ?? initialDiscussion(item)}
          onSave={editing ? target => {
            setRecords(current => current.map(record => record.code === item.code
              ? { ...record, previous: { ...record.previous, target: record.target }, target } : record))
            setEditing(false)
          } : undefined}
          onChange={next => setDiscussions(current => ({ ...current, [item.code]: next }))} />}
    />
    {view === 'grid' && <WorkbenchPagination label="仪器目录分页" previous="上一页" next="下一页"
      offset={offset} nextOffset={offset + pageSize < visible.length ? offset + pageSize : null}
      total={visible.length} pageSize={pageSize} onChange={setOffset} />}
    <BulkActionBar selectedCount={checked.length} onClear={clear}>
      <Button variant="ghost" size="sm" onClick={() => follow(true)}>关注</Button>
      <Button variant="ghost" size="sm" onClick={() => follow(false)}>取消关注</Button>
    </BulkActionBar>
  </>
}
