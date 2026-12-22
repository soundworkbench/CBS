import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import { Button, DataCard, EmptyState, StatusPill, WorkbenchTabs } from './patterns'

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
  /** Prefix row titles with item codes. Codes remain in tooltips and accessible names. */
  showCode?: boolean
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
const pixelsPerDay = { week: 16, month: 5.2, quarter: 2.2 }
function day(iso: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return NaN
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso) ? date.getTime() / dayMs : NaN
}

// Pad only the calendar. The requested range still clips tasks and progress.
function calendar(start: number, until: number, scale: GanttScale) {
  if (scale === 'week') return { start, until: Math.max(start + 28, until) }
  const step = scale === 'quarter' ? 3 : 1
  const first = new Date(start * dayMs)
  const last = new Date((until - 1) * dayMs)
  const from = first.setUTCMonth(Math.floor(first.getUTCMonth() / step) * step, 1)
  const end = last.setUTCMonth((Math.floor(last.getUTCMonth() / step) + 1) * step, 1)
  const minimum = first.setUTCMonth(first.getUTCMonth() + (scale === 'quarter' ? 12 : 9))
  return { start: from / dayMs, until: Math.max(end, minimum) / dayMs }
}

function periods(start: number, until: number, scale: GanttScale) {
  const ticks = []
  const crossYear = new Date(start * dayMs).getUTCFullYear() !== new Date((until - 1) * dayMs).getUTCFullYear()
  for (let cursor = start; cursor < until;) {
    const date = new Date(cursor * dayMs)
    const month = date.getUTCMonth()
    const quarter = Math.floor(month / 3) + 1
    const year = date.getUTCFullYear()
    const label = scale === 'week' ? `${month + 1}/${date.getUTCDate()}`
      : scale === 'month' ? `${crossYear ? year + '年' : ''}${month + 1}月` : `${year} Q${quarter}`
    if (scale === 'week') date.setUTCDate(date.getUTCDate() + 7 - (date.getUTCDay() + 6) % 7)
    else date.setUTCMonth(scale === 'month' ? month + 1 : quarter * 3, 1)
    const next = Math.min(until, date.getTime() / dayMs)
    ticks.push({ start: cursor, days: next - cursor, year: scale === 'week' && crossYear ? year : null, label })
    cursor = next
  }
  return ticks
}

function placeItem(item: GanttItem, from: number, until: number, axis: ReturnType<typeof calendar>) {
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
  const span = axis.until - axis.start
  const left = (first - axis.start + (milestone ? 0.5 : 0)) / span
  const width = milestone ? 0 : (last - first) / span
  const dates = milestone || item.start === item.end ? item.start : `${item.start} 至 ${item.end}`
  const label = milestone ? item.title : progress == null ? item.end.slice(5).replace('-', '/') : `${progress}%`
  return { item, milestone, left, width, fill, dates, label }
}

type Entry = NonNullable<ReturnType<typeof placeItem>>
const percent = (value: number) => `${value * 100}%`

function GanttRow({ entry, showCode, selected, select }: {
  entry: Entry
  showCode: boolean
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
        {showCode && item.code && <code translate="no">{item.code}</code>}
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

function useTimelinePan() {
  const drag = React.useRef<{ id: number, x: number, left: number } | null>(null)
  const moved = React.useRef(false)

  function finish(event: React.PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return
    drag.current = null
    delete event.currentTarget.dataset.panning
  }

  return {
    onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
      if (drag.current) return
      moved.current = false
      const target = event.target as Element
      const view = event.currentTarget
      if (event.pointerType !== 'mouse' || event.button !== 0 || target === view ||
          target.closest('.sw-rc-gantt-fixed') || view.scrollWidth <= view.clientWidth) return
      // Capture on the original target so a stationary press still clicks the row.
      target.setPointerCapture?.(event.pointerId)
      drag.current = { id: event.pointerId, x: event.clientX, left: view.scrollLeft }
    },
    onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
      const origin = drag.current
      if (!origin || origin.id !== event.pointerId) return
      const delta = origin.x - event.clientX
      if (!moved.current) {
        if (Math.abs(delta) < 5) return
        moved.current = true
        event.currentTarget.dataset.panning = 'true'
      }
      event.currentTarget.scrollLeft = origin.left + delta
    },
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture: finish,
    onClickCapture(event: React.MouseEvent<HTMLDivElement>) {
      if (moved.current && event.detail > 0) {
        moved.current = false
        event.preventDefault()
        event.stopPropagation()
      }
    },
  }
}

export function GanttTimeline({
  title, description, items, groups = [], rangeStart, rangeEnd, today,
  scale, onScaleChange, showCode = false, selectedItemId, onSelectItem,
}: GanttTimelineProps) {
  const [localScale, setLocalScale] = React.useState<GanttScale>('month')
  const [selection, setSelection] = React.useState<string>()
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set())
  const activeScale = scale ?? localScale
  const scroll = React.useRef<HTMLDivElement>(null)
  const column = React.useRef<HTMLSpanElement>(null)
  const pan = useTimelinePan()
  const selected = selectedItemId === undefined ? selection : selectedItemId
  const start = day(rangeStart)
  const until = day(rangeEnd) + 1
  const axis = calendar(start, until, activeScale)
  const days = axis.until - axis.start
  const density = pixelsPerDay[activeScale]
  const current = today ? day(today) : NaN
  const showToday = current >= start && current < until
  const todayOffset = current - axis.start + 0.5
  const buckets = new Map(groups.map(group => [group.id, [] as Entry[]]))
  const ungrouped: Entry[] = []
  for (const item of items) {
    const entry = start < until && placeItem(item, start, until, axis)
    if (!entry) continue
    const bucket = item.groupId == null ? undefined : buckets.get(item.groupId)
    if (bucket) bucket.push(entry)
    else ungrouped.push(entry)
  }
  const visibleGroups = groups.filter(group => buckets.get(group.id)!.length)
  const empty = !visibleGroups.length && !ungrouped.length
  const ticks = empty ? [] : periods(axis.start, axis.until, activeScale)

  function centerToday(event: React.MouseEvent) {
    const view = scroll.current
    if (!view || !column.current) return
    const visible = view.clientWidth - column.current.offsetWidth
    const instant = event.detail === 0 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    view.scrollTo({ left: Math.max(0, todayOffset * density - visible / 2), behavior: instant ? 'auto' : 'smooth' })
  }

  function toggle(id: string) {
    setCollapsed(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function row(entry: Entry) {
    return <GanttRow key={entry.item.id} entry={entry} showCode={showCode} selected={entry.item.id === selected}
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
        {showToday && <Button variant="ghost" size="sm" onClick={centerToday}>回到今日</Button>}
        <WorkbenchTabs<GanttScale> label="时间尺度" items={scales} value={activeScale}
          onChange={value => {
            if (scale === undefined) setLocalScale(value)
            onScaleChange?.(value)
          }} />
      </>}>
      {empty ? <EmptyState title="暂无排期数据" /> : (
        <div ref={scroll} {...pan} className="sw-rc-gantt-scroll" tabIndex={0} role="group" aria-label="排期时间轴">
          <div className="sw-rc-gantt-board" data-today={showToday || undefined} style={{
            width: `calc(var(--sw-gantt-column) + ${days * density}px)`,
            '--sw-gantt-today': showToday ? percent(todayOffset / days) : undefined,
          } as React.CSSProperties}>
            <div className="sw-rc-gantt-header">
              <span ref={column} className="sw-rc-gantt-fixed">任务与里程碑<small>{rangeStart} – {rangeEnd}</small></span>
              <div className="sw-rc-gantt-axis">
                {ticks.map(tick => <span key={tick.start} style={{ flexGrow: tick.days }} data-slot="gantt-period">
                  {tick.year != null && <small>{tick.year}</small>}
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
              {ticks.slice(1).map(tick => <i key={tick.start} style={{ left: percent((tick.start - axis.start) / days) }} />)}
            </div>
          </div>
        </div>
      )}
    </DataCard>
  )
}
