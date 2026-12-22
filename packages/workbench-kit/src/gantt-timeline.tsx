import * as React from 'react'
import { ChevronRight } from 'lucide-react'
import { Button, DataCard, EmptyState, StatusPill, Switch, WorkbenchTabs } from './patterns'
import { computeCriticalPath, day, dayMs, type GanttDependency, type GanttDependencyType } from './gantt-cpm'

export { computeCriticalPath, type GanttDependency, type GanttDependencyType } from './gantt-cpm'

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
  /** Finish-to-start predecessors with no lag. */
  dependsOn?: readonly string[]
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
  dependencies?: readonly GanttDependency[]
  /** Override automatic CPM membership, including links between these tasks. */
  criticalPathIds?: readonly string[] | ReadonlySet<string>
  showDependencies?: boolean
  onShowDependenciesChange?: (show: boolean) => void
  showCriticalPath?: boolean
  onShowCriticalPathChange?: (show: boolean) => void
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
const pixelsPerDay = { week: 16, month: 5.2, quarter: 2.2 }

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
type Span = readonly [from: number, to: number]
const percent = (value: number) => `${value * 100}%`

/** Space beside the calendar for links to and from its first and last day. Matches --sw-gantt-edge. */
const edge = 20
/** Straight run from a task edge to the first bend of a link. */
const exit = 8
/** Straight run from the last bend into a side of a task. It has to hold the arrow. */
const stub = 12
const radius = 5
/** Bars are 16px tall. The rounded tips of a milestone also sit 8px from its center. */
const half = 8
const arrow = { length: 6, half: 3.5 }

/** Outer edges of a bar or milestone, in track pixels. Links attach here. */
function extent({ left, width, milestone }: Entry, track: number): Span {
  const x = left * track
  if (!milestone) return [x, x + Math.max(2, width * track)]
  const center = Math.max(10, Math.min(track - 10, x))
  return [center - half, center + half]
}

type Side = 'left' | 'right'
const sides = (type: GanttDependencyType): [from: Side, to: Side] =>
  [type[0] === 'F' ? 'right' : 'left', type[1] === 'F' ? 'right' : 'left']

interface Shape {
  bar: Span
  milestone: boolean
}

/**
 * Column where an FS link would drop into its successor: the tip of a
 * milestone, or just inside the left edge of a task that starts within 20px.
 * Undefined when the two overlap in time or a task starts later than that.
 */
function dropColumn(source: Shape, target: Shape) {
  const x1 = source.bar[1]
  const [left, right] = target.bar
  const center = (left + right) / 2
  if (target.milestone) return center >= x1 + 1 ? center : undefined
  // A milestone is drawn wider than its date, so measure the schedule from its center.
  const finish = source.milestone ? x1 - half : x1
  if (left < finish - 2 || left - x1 >= exit + stub) return undefined
  const x = Math.max(Math.min(left + 8, center), Math.min(Math.max(right - 8, center), x1 + exit))
  return x >= x1 + 1 ? x : undefined
}

/**
 * Links own the space next to the edges they use. A label on such a side moves
 * into the bar when it fits on one solid color, and otherwise past the bend.
 */
function placeLabel(entry: Entry, track: number, busy?: ReadonlySet<Side>, reach = 0) {
  const [x1, x2] = extent(entry, track)
  const text = Array.from(entry.label).reduce((sum, char) => sum + (char > '\u2e7f' ? 12 : 7.5), 0)
  const box = text + 16
  // The extra 2px keeps the label background off the critical outline and the link.
  const after = x2 + 2 + (busy?.has('right') ? Math.max(stub, reach) : 0)
  const before = x1 - 2 - (busy?.has('left') ? stub : 0)
  const filled = x1 + (x2 - x1) * entry.fill
  const surface = entry.milestone ? undefined
    : x2 - filled >= text + 12 ? 'track' as const : filled - x1 >= text + 12 ? 'fill' as const : undefined
  const fits = after + box <= track
  if (surface && (busy?.has('right') || !fits)) {
    const to = surface === 'track' ? x2 : filled
    return { position: 'inside' as const, surface, span: [to - text - 12, to] as Span }
  }
  return fits || track - after >= before
    ? { position: 'after' as const, span: [after, Math.min(track, after + box)] as Span }
    : { position: 'before' as const, span: [Math.max(0, before - box), before] as Span }
}

type Label = ReturnType<typeof placeLabel> & { surface?: 'track' | 'fill' }

function GanttRow({ entry, track, placement, showCode, selected, select, critical, onHover }: {
  track: number
  placement: Label
  critical?: boolean
  onHover?: (id?: string) => void
  entry: Entry
  showCode: boolean
  selected: boolean
  select: () => void
}) {
  const { item, milestone, left, width, fill, dates, label } = entry
  const tone = item.tone ?? 'info'
  const name = [item.code, milestone && '里程碑', item.title, item.owner, item.statusLabel, dates,
    !milestone && item.progress != null && label, critical && '关键路径'].filter(Boolean).join('，')
  const { position, surface, span: [from, to] } = placement

  return (
    <button type="button" className="sw-rc-gantt-row" aria-pressed={selected} onClick={select}
      onMouseEnter={onHover && (() => onHover(item.id))} onMouseLeave={onHover && (() => onHover())}
      data-tone={tone} aria-label={name} title={item.summary ? `${name} · ${item.summary}` : name}>
      <span className="sw-rc-gantt-fixed">
        {showCode && item.code && <code translate="no">{item.code}</code>}
        <span className="sw-rc-gantt-name">{item.title}</span>
        {item.owner && <span className="sw-rc-gantt-owner">{item.owner}</span>}
        {item.statusLabel && <StatusPill tone={pillTones[tone]}>{item.statusLabel}</StatusPill>}
      </span>
      <span className="sw-rc-gantt-lane" data-gantt-id={item.id} aria-hidden="true">
        {milestone ? (
          <span data-slot="gantt-milestone" data-critical={critical} style={{ '--sw-gantt-date': percent(left) } as React.CSSProperties} />
        ) : (
          <span data-slot="gantt-bar" data-critical={critical} style={{ left: percent(left), width: percent(width) }}>
            <span data-slot="gantt-progress" style={{ width: percent(fill) }} />
          </span>
        )}
        <span className="sw-rc-gantt-label" data-position={position} data-surface={surface}
          style={position === 'after' ? { left: from, maxWidth: track - from }
            : { right: track - to, maxWidth: position === 'before' ? to : undefined }}>
          {label}
        </span>
      </span>
    </button>
  )
}

interface Lane extends Shape {
  id: string
  top: number
  bottom: number
  y: number
  /** Omitted when the label sits inside the bar. */
  label?: Span
}
type Point = readonly [x: number, y: number]

/** Count the lanes whose bar or label touches a polyline of horizontal and vertical segments. */
function collisions(points: readonly Point[], lanes: readonly Lane[]) {
  let bars = 0
  let labels = 0
  for (let index = 1; index < points.length; index++) {
    const [ax, ay] = points[index - 1]!
    const [bx, by] = points[index]!
    const [left, right, top, bottom] = [Math.min(ax, bx), Math.max(ax, bx), Math.min(ay, by), Math.max(ay, by)]
    for (const { y, bar, label } of lanes) {
      if (bottom <= y - half - 2 || top >= y + half + 2) continue
      if (right > bar[0] - 3 && left < bar[1] + 3) bars++
      if (label && right > label[0] && left < label[1]) labels++
    }
  }
  return { bars, labels }
}

/** Column for a clear drop from source to target, set beside the arrows already there. */
function findDrop(source: Lane, target: Lane, between: readonly Lane[], taken: readonly number[]) {
  const base = dropColumn(source, target)
  if (base == null) return undefined
  const clear = (x: number) => !(source.label && x > source.label[0] && source.bar[1] < source.label[1]) &&
    !between.some(({ bar, label }) => x > bar[0] - 1 && x < bar[1] + 1 || label && x > label[0] && x < label[1])
  // Every arrow meets a milestone at its tip. On a task, step aside while there is room.
  for (let x = base, step = 0; !target.milestone && step <= taken.length && x <= target.bar[1] - 8; step++, x += 7) {
    if (clear(x) && taken.every(other => Math.abs(other - x) >= 6)) return x
  }
  return clear(base) ? base : undefined
}

/**
 * FS links take a single bend where findDrop allows it. Every other link
 * leaves and enters horizontally at the outer edge of each task. One vertical
 * column gives three segments. When the stubs face away from each other the
 * link crosses over in the gap between two rows, giving five. In all cases, a
 * route around an unrelated bar beats a shorter one through it.
 */
function route(source: Lane, target: Lane, type: GanttDependencyType, lanes: readonly Lane[], track: number,
  taken: readonly number[], trunk?: number) {
  const [out, into] = sides(type)
  const x1 = source.bar[out === 'right' ? 1 : 0]
  const x2 = target.bar[into === 'right' ? 1 : 0]
  const heading = into === 'left' ? 1 : -1
  const b = x2 - heading * stub
  let a = x1 + (out === 'right' ? exit : -exit)
  // Follow a sibling that drops just beside the source, unless that costs the three-segment route.
  if (trunk != null && out === 'right' && trunk - x1 < stub + 2 && (a > b || trunk <= b)) a = trunk
  const down = target.y >= source.y
  const [first, last] = [lanes.indexOf(source), lanes.indexOf(target)]
  const crossed = lanes.slice(Math.min(first, last), Math.max(first, last) + 1)
  if (!down) crossed.reverse()
  const drop = type === 'FS' ? findDrop(source, target, crossed.slice(1, -1), taken) : undefined
  if (drop != null) {
    const step = down ? 1 : -1
    const tip = target.y - step * half
    return {
      drop,
      line: roundedPath([[x1, source.y], [drop, source.y], [drop, tip - step * arrow.length]]),
      head: `M ${tidy(drop)} ${tidy(tip)} l ${-arrow.half} ${-step * arrow.length} h ${2 * arrow.half} Z`,
    }
  }
  // Stay just off the row border so the link does not merge with it.
  const gaps = crossed.slice(0, -1).map(lane => down ? lane.bottom - 4 : lane.top + 4)

  const low = Math.max(out === 'right' ? a : -Infinity, into === 'right' ? b : -Infinity)
  const high = Math.min(out === 'left' ? a : Infinity, into === 'left' ? b : Infinity)
  // These distances line up with the links of the bar being passed.
  const columns = [a, b, ...crossed.slice(1, -1).flatMap(({ bar, label }) =>
    [bar[0] - stub, bar[1] + exit, ...label ? [label[0] - 4, label[1] + 4] : []])]
    .filter(x => x >= 6 - edge && x <= track + edge - 6)

  let best: { points: Point[], cost: number, blocked: boolean } | undefined
  function consider(...middle: Point[]) {
    const points: Point[] = [[a, source.y], ...middle, [b, target.y]]
    const { bars, labels } = collisions(points, crossed)
    let cost = bars * 1e6 + labels * 400 + middle.length * 30
    for (let index = 1; index < points.length; index++) {
      cost += Math.abs(points[index]![0] - points[index - 1]![0]) + Math.abs(points[index]![1] - points[index - 1]![1])
    }
    if (!best || cost < best.cost) best = { points, cost, blocked: bars > 0 }
  }
  for (const x of columns) if (x >= low && x <= high) consider([x, source.y], [x, target.y])
  for (const y of gaps) consider([a, y], [b, y])
  if (!best || best.blocked) {
    const [near, far] = [gaps[0]!, gaps[gaps.length - 1]!]
    for (const x of columns) {
      // Stay level with one end where its row is clear. That saves a jog into the gap.
      if (out === 'right' ? x >= a : x <= a) consider([x, source.y], [x, far], [b, far])
      if (into === 'left' ? x <= b : x >= b) consider([a, near], [x, near], [x, target.y])
      consider([a, near], [x, near], [x, far], [b, far])
    }
  }
  return {
    drop: undefined,
    line: roundedPath([[x1, source.y], ...best!.points, [x2 - heading * arrow.length, target.y]]),
    head: `M ${tidy(x2)} ${tidy(target.y)} l ${-heading * arrow.length} ${-arrow.half} v ${2 * arrow.half} Z`,
  }
}

const tidy = (value: number) => Math.round(value * 100) / 100

function roundedPath(points: readonly Point[]) {
  const distinct = points.filter(([x, y], index) => !index || x !== points[index - 1]![0] || y !== points[index - 1]![1])
  const corners = distinct.filter(([x, y], index) => {
    const previous = distinct[index - 1]
    const next = distinct[index + 1]
    if (!previous || !next) return true
    return !(previous[0] === x && x === next[0]) && !(previous[1] === y && y === next[1])
  })
  const path = [`M ${tidy(corners[0]![0])} ${tidy(corners[0]![1])}`]
  for (let index = 1; index < corners.length; index++) {
    const [x, y] = corners[index]!
    const [px, py] = corners[index - 1]!
    const command = (toX: number, toY: number) => py === y ? `H ${tidy(toX)}` : `V ${tidy(toY)}`
    const next = corners[index + 1]
    if (!next) {
      path.push(command(x, y))
      break
    }
    // Inner segments share their length between two bends. End segments have one.
    const before = (Math.abs(x - px) + Math.abs(y - py)) / (index === 1 ? 1 : 2)
    const after = (Math.abs(next[0] - x) + Math.abs(next[1] - y)) / (index === corners.length - 2 ? 1 : 2)
    const r = Math.min(radius, before, after)
    path.push(command(x - Math.sign(x - px) * r, y - Math.sign(y - py) * r),
      `Q ${tidy(x)} ${tidy(y)} ${tidy(x + Math.sign(next[0] - x) * r)} ${tidy(y + Math.sign(next[1] - y) * r)}`)
  }
  return path.join(' ')
}

type Schedule = ReturnType<typeof computeCriticalPath>
const useBoardLayout = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect
const layers = ['base', 'active', 'critical'] as const

function DependencyLayer({ edges, visible, labels, track, hovered, selected, criticalEdges }: {
  edges: Schedule['edges']
  visible: ReadonlyMap<string, Entry>
  labels: ReadonlyMap<string, Label>
  track: number
  hovered?: string
  selected?: string | null
  criticalEdges?: ReadonlySet<string>
}) {
  const layer = React.useRef<SVGSVGElement>(null)
  const [rows, setRows] = React.useState<{ id: string, top: number, bottom: number }[]>([])

  // Responsive titles, owners and group headings can all change row heights.
  // Measure in the board's coordinates so horizontal panning needs no updates.
  useBoardLayout(() => {
    const svg = layer.current!
    const board = svg.parentElement!
    const lanes = board.querySelectorAll<HTMLElement>('.sw-rc-gantt-lane')
    function measure() {
      const top = svg.getBoundingClientRect().top
      setRows(Array.from(lanes, lane => {
        const rect = lane.getBoundingClientRect()
        return { id: lane.dataset.ganttId!, top: rect.top - top, bottom: rect.bottom - top }
      }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    for (const child of board.children) if (child !== svg) observer.observe(child)
    return () => observer.disconnect()
  }, [visible])

  const routes = React.useMemo(() => {
    const lanes: Lane[] = []
    for (const { id, top, bottom } of rows) {
      const entry = visible.get(id)
      const label = labels.get(id)
      if (!entry || !label) continue
      lanes.push({ id, top, bottom, y: (top + bottom) / 2, bar: extent(entry, track), milestone: entry.milestone,
        label: label.position === 'inside' ? undefined : label.span })
    }
    const byId = new Map(lanes.map(lane => [lane.id, lane]))
    const pairs = edges.flatMap(({ fromId, toId, key, type }) => {
      const from = byId.get(fromId)
      const to = byId.get(toId)
      return from && to && from !== to ? [{ fromId, toId, key, type, from, to }] : []
    })
    // Short links pick their columns first. Longer ones then pass outside them or share them.
    const drops = new Map<string, number[]>()
    const trunks = new Map<string, number>()
    const drawn = new Map<string, ReturnType<typeof route>>()
    const distance = ({ from, to }: typeof pairs[number]) => Math.abs(to.y - from.y)
    for (const { key, type, from, to } of [...pairs].sort((one, other) => distance(one) - distance(other))) {
      const down = to.y >= from.y
      const taken = drops.get(`${down} ${to.id}`) ?? []
      const result = route(from, to, type, lanes, track, taken, trunks.get(`${down} ${from.id}`))
      if (result.drop != null) {
        drops.set(`${down} ${to.id}`, [...taken, result.drop])
        if (!trunks.has(`${down} ${from.id}`)) trunks.set(`${down} ${from.id}`, result.drop)
      }
      drawn.set(key, result)
    }
    return pairs.map(({ fromId, toId, key }) => ({ fromId, toId, key, ...drawn.get(key)! }))
  }, [edges, visible, labels, track, rows])

  const links = routes.map(link => {
    const active = [link.fromId, link.toId].some(id => id === hovered || id === selected)
    const critical = criticalEdges?.has(link.key)
    return { ...link, active, critical, layer: critical ? 'critical' : active ? 'active' : 'base' }
  })

  return <svg ref={layer} className="sw-rc-gantt-links" data-slot="gantt-dependencies" width={track}
    height="100%" aria-hidden="true" pointerEvents="none" fill="none" stroke="currentColor" strokeLinejoin="round">
    {layers.map(name => {
      const members = links.filter(link => link.layer === name)
      // Finish every halo first so that links in one layer can share a trunk.
      return <g key={name} data-layer={name} data-muted={(name === 'base' && criticalEdges != null) || undefined}>
        {name !== 'base' && members.map(link => <path key={link.key} data-slot="gantt-dependency-halo" d={link.line} />)}
        {members.map(link => <path key={link.key} data-slot="gantt-dependency" data-from={link.fromId} data-to={link.toId}
          data-critical={link.critical} data-active={link.active || undefined} d={link.line} />)}
        {members.map(link => <path key={link.key} data-slot="gantt-dependency-arrow" d={link.head} />)}
      </g>
    })}
  </svg>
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

const noGroups: readonly GanttGroup[] = []

function placeRows(items: readonly GanttItem[], groups: readonly GanttGroup[], start: number, until: number,
  axis: ReturnType<typeof calendar>, collapsed: ReadonlySet<string>) {
  const buckets = new Map(groups.map(group => [group.id, [] as Entry[]]))
  const ungrouped: Entry[] = []
  const visible = new Map<string, Entry>()
  for (const item of items) {
    const entry = start < until && placeItem(item, start, until, axis)
    if (!entry) continue
    const bucket = item.groupId == null ? undefined : buckets.get(item.groupId)
    if (bucket) bucket.push(entry)
    else ungrouped.push(entry)
    if (!bucket || !collapsed.has(item.groupId!)) visible.set(item.id, entry)
  }
  const visibleGroups = groups.filter(group => buckets.get(group.id)!.length)
  return { buckets, ungrouped, visibleGroups, visible }
}

export function GanttTimeline({
  title, description, items, groups = noGroups, rangeStart, rangeEnd, today,
  dependencies, criticalPathIds, showDependencies, onShowDependenciesChange, showCriticalPath, onShowCriticalPathChange,
  scale, onScaleChange, showCode = false, selectedItemId, onSelectItem,
}: GanttTimelineProps) {
  const [localScale, setLocalScale] = React.useState<GanttScale>('month')
  const [localLinks, setLocalLinks] = React.useState(true)
  const [localCritical, setLocalCritical] = React.useState(false)
  const [hovered, setHovered] = React.useState<string>()
  const [selection, setSelection] = React.useState<string>()
  const [collapsed, setCollapsed] = React.useState<Set<string>>(() => new Set())
  const activeScale = scale ?? localScale
  const scroll = React.useRef<HTMLDivElement>(null)
  const column = React.useRef<HTMLSpanElement>(null)
  const pan = useTimelinePan()
  const selected = selectedItemId === undefined ? selection : selectedItemId
  const start = day(rangeStart)
  const until = day(rangeEnd) + 1
  const axis = React.useMemo(() => calendar(start, until, activeScale), [start, until, activeScale])
  const days = axis.until - axis.start
  const density = pixelsPerDay[activeScale]
  const track = days * density
  const current = today ? day(today) : NaN
  const showToday = current >= start && current < until
  const todayOffset = current - axis.start + 0.5
  const { buckets, ungrouped, visibleGroups, visible } = React.useMemo(
    () => placeRows(items, groups, start, until, axis, collapsed), [items, groups, start, until, axis, collapsed])
  const path = React.useMemo(() => dependencies?.length || items.some(item => item.dependsOn?.length)
    ? computeCriticalPath(items, dependencies) : undefined, [items, dependencies])
  const hasLinks = Boolean(path?.edges.length)
  const linksOn = showDependencies ?? localLinks
  const labels = React.useMemo(() => {
    const busy = new Map<string, Set<Side>>()
    const reach = new Map<string, number>()
    const shape = (entry: Entry): Shape => ({ bar: extent(entry, track), milestone: entry.milestone })
    for (const { fromId, toId, type } of linksOn && path?.edges || []) {
      const from = visible.get(fromId)
      const to = visible.get(toId)
      if (from === to || !from || !to) continue
      const [out, into] = sides(type)
      for (const [id, side] of [[fromId, out], [toId, into]] as const) {
        busy.set(id, (busy.get(id) ?? new Set<Side>()).add(side))
      }
      // Make room for a drop close to the bar. Longer links go around the label instead.
      const source = shape(from)
      const drop = type === 'FS' ? dropColumn(source, shape(to)) : undefined
      const offset = drop == null ? 0 : drop - source.bar[1]
      if (offset <= exit + stub + half) reach.set(fromId, Math.max(reach.get(fromId) ?? 0, offset))
    }
    return new Map(Array.from(visible, ([id, entry]) =>
      [id, placeLabel(entry, track, busy.get(id), reach.get(id))] as const))
  }, [visible, track, path, linksOn])
  const override = React.useMemo(() => criticalPathIds && new Set(criticalPathIds), [criticalPathIds])
  const cyclic = path?.hasCycle && !override
  const critical = (showCriticalPath ?? localCritical) && !cyclic
    ? override ?? (hasLinks ? path?.criticalNodeIds : undefined) : undefined
  const criticalEdges = React.useMemo(() => {
    if (!critical || !path) return undefined
    if (!override) return path.criticalEdgeKeys
    return new Set(path.edges.filter(edge => override.has(edge.fromId) && override.has(edge.toId)).map(edge => edge.key))
  }, [critical, path, override])
  const empty = !visibleGroups.length && !ungrouped.length
  const ticks = empty ? [] : periods(axis.start, axis.until, activeScale)

  function centerToday(event: React.MouseEvent) {
    const view = scroll.current
    if (!view || !column.current) return
    const visible = view.clientWidth - column.current.offsetWidth
    const instant = event.detail === 0 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    view.scrollTo({ left: Math.max(0, edge + todayOffset * density - visible / 2), behavior: instant ? 'auto' : 'smooth' })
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
    return <GanttRow key={entry.item.id} entry={entry} track={track} placement={labels.get(entry.item.id)!} showCode={showCode} selected={entry.item.id === selected}
      critical={critical?.has(entry.item.id)} onHover={hasLinks && linksOn ? setHovered : undefined}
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
          {critical?.size ? <li data-tone="danger">关键路径</li> : null}
        </ul>
        {hasLinks && <div className="sw-rc-gantt-options">
          <label><Switch checked={linksOn} onCheckedChange={value => {
            if (showDependencies === undefined) setLocalLinks(value)
            onShowDependenciesChange?.(value)
          }} />依赖线</label>
          <label><Switch checked={Boolean(critical)} disabled={cyclic} onCheckedChange={value => {
            if (showCriticalPath === undefined) setLocalCritical(value)
            onShowCriticalPathChange?.(value)
          }} />关键路径</label>
          {cyclic && <span role="status">存在循环依赖，无法计算关键路径</span>}
        </div>}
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
            width: `calc(var(--sw-gantt-column) + ${track}px + 2 * var(--sw-gantt-edge))`,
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
            {path && hasLinks && linksOn && <DependencyLayer edges={path.edges} visible={visible} labels={labels}
              track={track} hovered={hovered} selected={selected} criticalEdges={criticalEdges} />}
          </div>
        </div>
      )}
    </DataCard>
  )
}
