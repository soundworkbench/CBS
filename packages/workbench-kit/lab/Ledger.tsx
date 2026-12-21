import * as React from 'react'
import {
  Badge, Button, Checkbox, PageHeader, Select, StatusPill, Table, TableBody, TableCell,
  TableHead, TableHeader, TableRow,
} from '../src/patterns'
import { ChevronRight } from '../src/shared-icons'
import { Star } from 'lucide-react'
import { BulkActionBar, FilterBar, RecordCard, RecordCollectionView, RelatedRecordsSection } from '../src/records'

const tones = { 进行中: 'info', 待评审: 'warn', 已完成: 'ok', 已暂停: 'danger' } as const

interface Project {
  code: string
  title: string
  team: string
  milestone: string
  target: string
  due: string
  status: keyof typeof tones
}

const projects: Project[] = [
  { code: 'RD-101', title: '激光测距模块', team: '光学组', milestone: '样机验证', target: '量程 50 m', due: '06-03', status: '进行中' },
  { code: 'RD-102', title: '微压差变送器', team: '传感组', milestone: '方案评审', target: '分辨率 1 Pa', due: '06-04', status: '待评审' },
  { code: 'RD-103', title: '多通道振动分析仪', team: '信号组', milestone: '整机联调', target: '同步采集 16 路', due: '06-06', status: '进行中' },
  { code: 'RD-104', title: '便携式光功率计', team: '光学组', milestone: '试产验收', target: '波长 850 nm', due: '06-08', status: '已完成' },
  { code: 'RD-105', title: '恒温校准槽', team: '热工组', milestone: '温控标定', target: '波动度 ±0.02 °C', due: '06-12', status: '已暂停' },
  { code: 'RD-106', title: '扭矩测试台', team: '传感组', milestone: '样机验证', target: '额定扭矩 200 N·m', due: '06-15', status: '进行中' },
  { code: 'RD-107', title: '宽带阻抗分析仪', team: '信号组', milestone: '设计冻结', target: '带宽 20 MHz', due: '06-17', status: '待评审' },
  { code: 'RD-108', title: '红外测温探头', team: '热工组', milestone: '试产验收', target: '上限 800 °C', due: '06-20', status: '已完成' },
  { code: 'RD-109', title: '精密位移传感器', team: '传感组', milestone: '精度标定', target: '分辨率 2 μm', due: '06-23', status: '进行中' },
  { code: 'RD-110', title: '光谱采集终端', team: '光学组', milestone: '方案评审', target: '采样率 2 kHz', due: '06-26', status: '待评审' },
]

function statusPill({ status }: Project) {
  return <StatusPill tone={tones[status]}>{status}</StatusPill>
}

export function Ledger() {
  const [search, setSearch] = React.useState('')
  const [status, setStatus] = React.useState('')
  const [team, setTeam] = React.useState('')
  const [checked, setChecked] = React.useState<string[]>([])
  const [following, setFollowing] = React.useState(new Set<string>())
  const query = search.trim().toLowerCase()
  const matching = projects.filter(item => (!team || item.team === team) &&
    [item.code, item.title, item.team].some(field => field.toLowerCase().includes(query)))
  const visible = matching.filter(item => !status || item.status === status)
  const clear = () => setChecked([])
  const reset = () => { setStatus(''); setTeam(''); setSearch(''); clear() }

  function follow(enable: boolean) {
    const next = new Set(following)
    for (const code of checked) {
      if (enable) next.add(code)
      else next.delete(code)
    }
    setFollowing(next)
    clear()
  }

  return <>
    <PageHeader title="仪器研发台账" eyebrow="样例 A · 2026 年 6 月"
      description="打开项目查看关联单据，按 ↑ / ↓ 在筛选结果中切换。"
      badge={<Badge role="status">{visible.length} / {projects.length} 项</Badge>} />
    <RecordCollectionView items={visible} getItemId={item => item.code}
      onViewModeChange={clear}
      filters={<FilterBar searchLabel="搜索项目" placeholder="搜索编号、项目或小组…" search={search}
        onSearchChange={value => { setSearch(value); clear() }}
        filters={<Select label="研发小组" value={team} onValueChange={value => { setTeam(value); clear() }}
          options={[{ value: '', label: '全部小组' },
            ...Array.from(new Set(projects.map(item => item.team)), value => ({ value, label: value }))]} />}
        quickFilters={Object.keys(tones).map(id => ({
          id, label: id, count: matching.filter(item => item.status === id).length, selected: status === id,
          onClick: () => { setStatus(status === id ? '' : id); clear() },
        }))}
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
                <TableCell><time dateTime={`2026-${item.due}`}>2026-{item.due}</time></TableCell>
                <TableCell>{statusPill(item)}</TableCell>
              </TableRow>)}
          </TableBody>
        </Table>}
      renderCard={(item, { selected, onSelect }) =>
        <RecordCard code={item.code} title={item.title} owner={item.team} subtitle={item.target}
          tags={following.has(item.code) ? ['已关注'] : undefined}
          status={statusPill(item)} selected={selected} onClick={onSelect}
          fields={[{ label: '里程碑', value: item.milestone }, { label: '计划日期', value: item.due }]} />}
      getDetailProps={item => ({
        code: item.code, title: item.title, status: statusPill(item),
        description: `${item.team} · ${item.target} · 计划 2026-${item.due}`,
      })}
      renderDetail={item =>
        <RelatedRecordsSection title="关联单据" items={[
          { id: 'spec', code: `${item.code}-01`, title: '研发任务书', meta: item.team, status: { label: '已确认', tone: 'ok' } },
          { id: 'review', code: `${item.code}-02`, title: item.milestone + '记录', meta: item.target, status: statusPill(item) },
        ]} />}
    />
    <BulkActionBar selectedCount={checked.length} onClear={clear}>
      <Button variant="ghost" size="sm" onClick={() => follow(true)}>关注</Button>
      <Button variant="ghost" size="sm" onClick={() => follow(false)}>取消关注</Button>
    </BulkActionBar>
  </>
}
