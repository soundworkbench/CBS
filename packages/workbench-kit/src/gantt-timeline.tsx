import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import { DataCard, EmptyState, StatusPill, WorkbenchTabs } from './patterns'

export type GanttScale = 'month' | 'quarter' | 'week'

export interface GanttGroup {
  id: string
  title: string
  subtitle?: string
}

export interface GanttItem {
  id: string
  groupId?: string
  code?: string
  title: string
  owner?: string
  start: string
  end: string
  /** Percentage of the full task duration, from 0 to 100. */
  progress?: number
  kind?: 'task' | 'milestone'
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger'
  statusLabel?: string
  summary?: string
}

export interface GanttTimelineProps {
  title?: string
  description?: React.ReactNode
  /** Inclusive calendar dates in YYYY-MM-DD format. Weeks start on Monday. */
  rangeStart: string
  rangeEnd: string
  today?: string
  scale?: GanttScale
  onScaleChange?: (scale: GanttScale) => void
  groups?: readonly GanttGroup[]
  items: readonly GanttItem[]
  selectedItemId?: string | null
  onSelectItem?: (item: GanttItem) => void
}

const scales = [
  { key: 'week', label: '周' }, { key: 'month', label: '月' }, { key: 'quarter', label: '季' },
] as const
const legend = [
  ['info', '正常推进'], ['warning', '风险预警'], ['success', '已完成'], ['milestone', '里程碑'],
] as const
const pillTones = { neutral: 'neutral', info: 'info', success: 'ok', warning: 'warn', danger: 'danger' } as const

// Use UTC day indices throughout. Both the axis and the bars use half-open intervals.
const dayMs = 86_400_000
function day(iso: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return NaN
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso) ? date.getTime() / dayMs : NaN
}

function periods(start: number, until: number, scale: GanttScale) {
  const ticks = []
  for (let cursor = start; cursor < until;) {
    const date = new Date(cursor * dayMs)
    const month = date.getUTCMonth()
    const quarter = Math.floor(month / 3) + 1
    const label = scale === 'week' ? `${month + 1}/${date.getUTCDate()}`
      : scale === 'month' ? `${month + 1}月` : `Q${quarter}`
    const year = date.getUTCFullYear()
    if (scale === 'week') date.setUTCDate(date.getUTCDate() + 7 - (date.getUTCDay() + 6) % 7)
    else date.setUTCMonth(scale === 'month' ? month + 1 : quarter * 3, 1)
    const next = Math.min(until, date.getTime() / dayMs)
    ticks.push({ start: cursor, days: next - cursor, year, label })
    cursor = next
  }
  return ticks
}

function placeItem(item: GanttItem, from: number, until: number) {
  const start = day(item.start)
  const end = day(item.end) + 1
  const milestone = item.kind === 'milestone'
  if (!(start < end && start < until && (milestone ? start >= from : end > from))) return null

  const first = Math.max(start, from)
  const last = Math.min(end, until)
  const progress = item.progress != null && Number.isFinite(item.progress)
    ? Math.min(100, Math.max(0, item.progress)) : undefined
  // Clipping a task must not restart its progress at the left edge of the viewport.
  const completed = start + (end - start) * (progress ?? 0) / 100
  const fill = Math.max(0, Math.min(1, (completed - first) / (last - first)))
  const left = (first - from + (milestone ? 0.5 : 0)) / (until - from)
  const width = milestone ? 0 : (last - first) / (until - from)
  const dates = milestone || item.start === item.end ? item.start : `${item.start} 至 ${item.end}`
  const label = milestone ? item.title : progress == null ? item.end.slice(5).replace('-', '/') : `${progress}%`
  return { item, milestone, left, width, fill, dates, label }
}

type Entry = NonNullable<ReturnType<typeof placeItem>>
const percent = (value: number) => `${value * 100}%`

function GanttRow({ entry, selected, select }: {
  entry: Entry
  selected: boolean
  select: () => void
}) {
  const { item, milestone, left, width, fill, dates, label } = entry
  const tone = item.tone ?? 'info'
  const name = [item.code, milestone && '里程碑', item.title, item.owner, item.statusLabel, dates,
    !milestone && item.progress != null && label].filter(Boolean).join('，')
  const before = milestone ? left > 0.5 : left + width > 0.8 && left > 0.25
  const inside = !before && left + width > 0.8
  const anchor = before ? left : left + width

  return (
    <button type="button" className="sw-rc-gantt-row" aria-pressed={selected} onClick={select}
      data-tone={tone} aria-label={name} title={item.summary ? `${name} · ${item.summary}` : name}>
      <span className="sw-rc-gantt-fixed">
        {item.code && <code translate="no">{item.code}</code>}
        <span className="sw-rc-gantt-name">{item.title}</span>
        {item.owner && <span className="sw-rc-gantt-owner">{item.owner}</span>}
        {item.statusLabel && <StatusPill tone={pillTones[tone]}>{item.statusLabel}</StatusPill>}
      </span>
      <span className="sw-rc-gantt-lane" aria-hidden="true">
        {milestone ? (
          <span data-slot="gantt-milestone" style={{ '--sw-gantt-date': percent(left) } as React.CSSProperties} />
        ) : (
          <span data-slot="gantt-bar" style={{ left: percent(left), width: percent(width) }}>
            <span data-slot="gantt-progress" style={{ width: percent(fill) }} />
          </span>
        )}
        <span className="sw-rc-gantt-label" data-position={inside ? 'inside' : before ? 'before' : 'after'}
          style={{ maxWidth: percent(inside ? width : before ? anchor : 1 - anchor),
            ...(before || inside ? { right: percent(1 - anchor) } : { left: percent(anchor) }) }}>
          {label}
        </span>
      </span>
    </button>
  )
}

export function GanttTimeline({
  title, description, items, groups = [], rangeStart, rangeEnd, today,
  scale, onScaleChange, selectedItemId, onSelectItem,
}: GanttTimelineProps) {
  const [localScale, setLocalScale] = React.useState<GanttScale>('month')
  const [selection, setSelection] = React.useState<string>()
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set())
  const activeScale = scale ?? localScale
  const selected = selectedItemId === undefined ? selection : selectedItemId
  const start = day(rangeStart)
  const until = day(rangeEnd) + 1
  const current = today ? day(today) : NaN
  const showToday = current >= start && current < until
  const buckets = new Map(groups.map(group => [group.id, [] as Entry[]]))
  const ungrouped: Entry[] = []
  for (const item of items) {
    const entry = start < until && placeItem(item, start, until)
    if (!entry) continue
    const bucket = item.groupId == null ? undefined : buckets.get(item.groupId)
    if (bucket) bucket.push(entry)
    else ungrouped.push(entry)
  }
  const visibleGroups = groups.filter(group => buckets.get(group.id)!.length)
  const empty = !visibleGroups.length && !ungrouped.length
  const ticks = empty ? [] : periods(start, until, activeScale)

  function toggle(id: string) {
    setCollapsed(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function row(entry: Entry) {
    return <GanttRow key={entry.item.id} entry={entry} selected={entry.item.id === selected}
      select={() => {
        if (selectedItemId === undefined) setSelection(entry.item.id)
        onSelectItem?.(entry.item)
      }} />
  }

  return (
    <DataCard className="sw-rc-gantt" data-slot="gantt-timeline" aria-label={title || '甘特图'}
      title={title || description ? <>
        {title && <h2>{title}</h2>}
        {description && <div className="sw-rc-gantt-description">{description}</div>}
      </> : undefined}
      actions={empty ? undefined : <>
        <ul className="sw-rc-gantt-legend" aria-label="排期图例">
          {legend.map(([tone, text]) => <li key={tone} data-tone={tone}>{text}</li>)}
        </ul>
        <WorkbenchTabs<GanttScale> label="时间尺度" items={scales} value={activeScale}
          onChange={value => {
            if (scale === undefined) setLocalScale(value)
            onScaleChange?.(value)
          }} />
      </>}>
      {empty ? <EmptyState title="暂无排期数据" /> : (
        <div className="sw-rc-gantt-scroll" tabIndex={0} role="group" aria-label="排期时间轴">
          <div className="sw-rc-gantt-board" data-today={showToday || undefined} style={{
            minWidth: `calc(var(--sw-gantt-column) + ${Math.max(20, ticks.length * (activeScale === 'week' ? 4 : 6))}rem)`,
            '--sw-gantt-today': showToday ? percent((current - start + 0.5) / (until - start)) : undefined,
          } as React.CSSProperties}>
            <div className="sw-rc-gantt-header">
              <span className="sw-rc-gantt-fixed">任务与里程碑<small>{rangeStart} – {rangeEnd}</small></span>
              <div className="sw-rc-gantt-axis">
                {ticks.map(tick => <span key={tick.start} style={{ flexGrow: tick.days }} data-slot="gantt-period">
                  {rangeStart.slice(0, 4) !== rangeEnd.slice(0, 4) && <small>{tick.year}</small>}
                  {tick.label}
                </span>)}
                {showToday && <time dateTime={today} data-slot="gantt-today">今日</time>}
              </div>
            </div>
            {visibleGroups.map(group => {
              const entries = buckets.get(group.id)!
              const open = !collapsed.has(group.id)
              return <React.Fragment key={group.id}>
                <button className="sw-rc-gantt-group" type="button" aria-expanded={open} onClick={() => toggle(group.id)}>
                  <span className="sw-rc-gantt-fixed">
                    <ChevronRight size={15} aria-hidden="true" />
                    <strong>{group.title}</strong>
                    {group.subtitle && <span>{group.subtitle}</span>}
                    <span>{entries.length}</span>
                  </span>
                </button>
                {open && entries.map(row)}
              </React.Fragment>
            })}
            {ungrouped.map(row)}
            <div className="sw-rc-gantt-guides">
              {ticks.slice(1).map(tick => <i key={tick.start} style={{ left: percent((tick.start - start) / (until - start)) }} />)}
            </div>
          </div>
        </div>
      )}
    </DataCard>
  )
}
