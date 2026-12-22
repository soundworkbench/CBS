import * as React from 'react'
import { Box, RotateCcw } from 'lucide-react'
import { Button, Label, Switch } from './controls'
import { EmptyState } from './feedback'
import { StatusPill, type StatusPillProps } from './status-pill'

export interface RelationGraphNode {
  id: string
  /** Nodes sharing a group form one column. Groups default to first appearance order. */
  group: string
  /** Optional explicit left-to-right order for the group. */
  level?: number
  title: string
  subtitle?: string
  icon?: React.ReactNode
  status?: { label: string; tone?: StatusPillProps['tone'] }
  count?: number
}

export interface RelationGraphEdge {
  source: string
  target: string
}

export interface RelationGraphProps {
  title?: string
  nodes: readonly RelationGraphNode[]
  edges: readonly RelationGraphEdge[]
  onSelectNode?: (node: RelationGraphNode) => void
  /** The selection was cleared, by choosing the same node again, with Escape or by resetting the view. */
  onClearSelection?: () => void
}

const width = 232
const height = 76
const columnStep = width + 88
const rowStep = height + 20
const heading = 36
type Point = { x: number; y: number }

function layout(nodes: readonly RelationGraphNode[]) {
  const groups = new Map<string, RelationGraphNode[]>()
  for (const node of nodes) {
    if (!groups.has(node.group)) groups.set(node.group, [])
    groups.get(node.group)!.push(node)
  }
  const columns = [...groups].sort(([, a], [, b]) => (a[0]?.level ?? 0) - (b[0]?.level ?? 0))
  const rows = Math.max(1, ...columns.map(([, items]) => items.length))
  const positions = new Map<string, Point>()
  columns.forEach(([, items], column) => {
    items.forEach((node, row) => positions.set(node.id, {
      x: column * columnStep,
      y: heading + ((rows - items.length) / 2 + row) * rowStep,
    }))
  })
  return {
    columns, positions,
    width: Math.max(0, columns.length - 1) * columnStep + width,
    height: heading + (rows - 1) * rowStep + height,
  }
}

function path(from: Point, to: Point) {
  const y = from.y + height / 2
  const end = to.y + height / 2
  if (from.x === to.x) {
    const x = from.x + width
    return `M${x} ${y - 10} C${x + 44} ${y - 10} ${x + 44} ${end + 10} ${x} ${end + 10}`
  }
  const start = from.x < to.x ? from.x + width : from.x
  const finish = from.x < to.x ? to.x : to.x + width
  const mid = (start + finish) / 2
  return `M${start} ${y} C${mid} ${y} ${mid} ${end} ${finish} ${end}`
}

function connections(nodes: readonly RelationGraphNode[], edges: readonly RelationGraphEdge[]) {
  const incoming = new Map<string, RelationGraphEdge[]>()
  const outgoing = new Map<string, RelationGraphEdge[]>()
  for (const node of nodes) {
    incoming.set(node.id, [])
    outgoing.set(node.id, [])
  }
  for (const edge of edges) {
    if (!incoming.has(edge.target) || !outgoing.has(edge.source)) continue
    incoming.get(edge.target)!.push(edge)
    outgoing.get(edge.source)!.push(edge)
  }

  return (start: string | undefined) => {
    if (start === undefined || !incoming.has(start)) return
    const related = new Set<string>()
    const paths = new Set<RelationGraphEdge>()
    // Keep the two walks separate so a common parent doesn't pull in siblings.
    function walk(graph: Map<string, RelationGraphEdge[]>, direction: 'source' | 'target', root: string) {
      const visited = new Set<string>()
      const queue = [root]
      for (const id of queue) {
        if (visited.has(id)) continue
        visited.add(id)
        related.add(id)
        for (const edge of graph.get(id)!) {
          paths.add(edge)
          queue.push(edge[direction])
        }
      }
    }
    walk(incoming, 'source', start)
    walk(outgoing, 'target', start)
    return { related, paths }
  }
}

/** Names the direct neighbours, which otherwise show only as lines. */
function describeNeighbours(nodes: readonly RelationGraphNode[], edges: readonly RelationGraphEdge[]) {
  const titles = new Map(nodes.map(node => [node.id, node.title]))
  const names = (ids: string[]) => [...new Set(ids)].flatMap(id => titles.get(id) ?? []).join('、')
  return new Map(nodes.map(({ id }, index) => {
    const upstream = names(edges.filter(edge => edge.target === id).map(edge => edge.source))
    const downstream = names(edges.filter(edge => edge.source === id).map(edge => edge.target))
    const text = [upstream && `直接上游：${upstream}`, downstream && `直接下游：${downstream}`].filter(Boolean).join('；')
    return [id, { index, text: text || '没有直接上下游' }]
  }))
}

export function RelationGraph({ title = '关系图谱', nodes, edges, onSelectNode, onClearSelection }: RelationGraphProps) {
  const marker = React.useId()
  const viewport = React.useRef<HTMLDivElement>(null)
  const [selected, setSelected] = React.useState<string>()
  const [hovered, setHovered] = React.useState<string>()
  const [onlyRelated, setOnlyRelated] = React.useState(false)
  const neighbours = React.useMemo(() => describeNeighbours(nodes, edges), [nodes, edges])
  const trace = React.useMemo(() => connections(nodes, edges), [nodes, edges])
  const selection = React.useMemo(() => trace(selected), [trace, selected])
  const highlight = trace(hovered) ?? selection
  const filtered = onlyRelated && selection
  const view = React.useMemo(() => layout(filtered ? nodes.filter(node => filtered.related.has(node.id)) : nodes),
    [nodes, filtered])

  function clear() {
    setSelected(undefined)
    setHovered(undefined)
    setOnlyRelated(false)
    if (selected !== undefined) onClearSelection?.()
  }

  function reset() {
    // The button disappears with the selection.
    viewport.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
    clear()
    if (viewport.current) viewport.current.scrollLeft = 0
  }

  return <section className="sw-rc-graph" data-slot="relation-graph" aria-label={title}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !selection || event.defaultPrevented) return
      event.preventDefault()
      event.stopPropagation()
      clear()
    }}>
    <header>
      <h3>{title}</h3>
      <span aria-live="polite">{view.positions.size} 个节点</span>
      <Label>
        <Switch disabled={!selection} checked={!!filtered} onCheckedChange={setOnlyRelated} />仅看关联
      </Label>
      {selection && <Button variant="ghost" size="sm" onClick={reset}><RotateCcw size={14} aria-hidden />重置视图</Button>}
    </header>
    {!nodes.length ? <EmptyState title="暂无关联节点" /> : <div className="sw-rc-graph-scroll" ref={viewport}>
      <div className="sw-rc-graph-canvas" style={{ width: view.width, height: view.height }}>
        <svg width={view.width} height={view.height} aria-hidden="true" focusable="false">
          <defs>
            {['base', 'active'].map(kind => <marker key={kind} id={marker + kind} markerWidth="8" markerHeight="8"
              refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse">
              <path d="M0 0 L8 4 L0 8 Z" fill={kind === 'base' ? 'var(--sw-graph-line)' : 'var(--sw-accent)'} />
            </marker>)}
          </defs>
          {edges.map((edge, index) => {
            const from = view.positions.get(edge.source)
            const to = view.positions.get(edge.target)
            if (!from || !to || (filtered && !filtered.paths.has(edge))) return null
            const active = highlight?.paths.has(edge)
            return <path key={index} d={path(from, to)} fill="none" data-highlighted={active}
              stroke={active ? 'var(--sw-accent)' : 'var(--sw-graph-line)'} strokeWidth={active ? 2 : 1.5}
              opacity={active === false ? 0.4 : 1} markerEnd={`url(#${marker}${active ? 'active' : 'base'})`} />
          })}
        </svg>
        {view.columns.map(([group, items], column) => <div key={group} role="group" aria-label={group}>
          <strong style={{ left: column * columnStep, width }} title={group}>{group}</strong>
          {items.map(node => {
            const { x, y } = view.positions.get(node.id)!
            const { index, text } = neighbours.get(node.id)!
            return <button key={node.id} type="button" className="sw-rc-graph-node"
              style={{ left: x, top: y, width, height }} aria-pressed={selected === node.id}
              aria-describedby={`${marker}-${index}`}
              data-highlighted={highlight?.related.has(node.id)}
              onMouseEnter={() => setHovered(node.id)} onMouseLeave={() => setHovered(undefined)}
              onClick={() => {
                setHovered(undefined)
                if (selected === node.id) return clear()
                setSelected(node.id)
                onSelectNode?.(node)
              }}>
              <span aria-hidden="true">{node.icon ?? <Box size={18} />}</span>
              <strong title={node.title}>{node.title}</strong>
              {node.count != null && <span className="sw-rc-graph-count">{node.count}</span>}
              <span className="sw-rc-graph-meta">
                <span title={node.subtitle ?? node.id}>{node.subtitle ?? node.id}</span>
                {node.status && <StatusPill tone={node.status.tone}>{node.status.label}</StatusPill>}
              </span>
              <span id={`${marker}-${index}`} hidden>{text}</span>
            </button>
          })}
        </div>)}
      </div>
    </div>}
  </section>
}
