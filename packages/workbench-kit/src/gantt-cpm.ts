import type { GanttItem } from './gantt-timeline'

export type GanttDependencyType = 'FS' | 'SS' | 'FF' | 'SF'

export interface GanttDependency {
  id?: string
  fromId: string
  toId: string
  type?: GanttDependencyType
  lagDays?: number
}

export const dayMs = 86_400_000
export function day(iso: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return NaN
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(iso) ? date.getTime() / dayMs : NaN
}

interface Edge extends GanttDependency {
  key: string
  type: GanttDependencyType
  lagDays: number
}

interface Task {
  id: string
  duration: number
  earliest: number
  latest: number
  incoming: number
  outgoing: { edge: Edge, target: Task, offset: number }[]
}

const epsilon = 1e-9

/**
 * Dates give inclusive durations, with zero days for milestones. All tasks
 * share a project origin. Planned start dates do not constrain the CPM pass.
 * Edge keys identify constraints by [fromId, toId, type, lagDays] across both
 * input forms. A cycle leaves the links available but invalidates all floats.
 * `skipped` counts links dropped for a missing or undated task or an invalid lag.
 */
export function computeCriticalPath(items: readonly GanttItem[], dependencies: readonly GanttDependency[] = []) {
  const tasks = new Map<string, Task>()
  for (const item of items) {
    const days = day(item.end) - day(item.start) + 1
    if (!(days > 0)) continue
    tasks.set(item.id, {
      id: item.id, duration: item.kind === 'milestone' ? 0 : days,
      earliest: 0, latest: 0, incoming: 0, outgoing: [],
    })
  }

  const edges: Edge[] = []
  const seen = new Set<string>()
  let skipped = 0
  function add({ id, fromId, toId, type = 'FS', lagDays = 0 }: GanttDependency) {
    const source = tasks.get(fromId)
    const target = tasks.get(toId)
    if (!source || !target || !Number.isFinite(lagDays)) {
      skipped++
      return
    }
    const key = JSON.stringify([fromId, toId, type, lagDays])
    if (seen.has(key)) return
    seen.add(key)
    const edge = { key, id, fromId, toId, type, lagDays }
    // Convert every relation to a lower bound on the successor's start.
    const offset = (type[0] === 'F' ? source.duration : 0) + lagDays - (type[1] === 'F' ? target.duration : 0)
    source.outgoing.push({ edge, target, offset })
    target.incoming++
    edges.push(edge)
  }
  for (const dependency of dependencies) add(dependency)
  for (const item of items) {
    for (const fromId of item.dependsOn ?? []) add({ fromId, toId: item.id })
  }

  const order = Array.from(tasks.values()).filter(task => !task.incoming)
  let finish = 0
  for (const source of order) {
    finish = Math.max(finish, source.earliest + source.duration)
    for (const { target, offset } of source.outgoing) {
      target.earliest = Math.max(target.earliest, source.earliest + offset)
      if (--target.incoming === 0) order.push(target)
    }
  }

  const totalFloat = new Map<string, number>()
  const criticalNodeIds = new Set<string>()
  const criticalEdgeKeys = new Set<string>()
  const result = { edges, skipped, totalFloat, criticalNodeIds, criticalEdgeKeys, hasCycle: order.length !== tasks.size }
  if (result.hasCycle) return result

  for (const source of order.reverse()) {
    source.latest = finish - source.duration
    for (const { target, offset } of source.outgoing) {
      source.latest = Math.min(source.latest, target.latest - offset)
    }
    const slack = source.latest - source.earliest
    totalFloat.set(source.id, slack < epsilon ? 0 : slack)
    if (slack >= epsilon) continue
    criticalNodeIds.add(source.id)
    for (const { edge, target, offset } of source.outgoing) {
      if (criticalNodeIds.has(target.id) && Math.abs(target.earliest - source.earliest - offset) < epsilon) {
        criticalEdgeKeys.add(edge.key)
      }
    }
  }
  return result
}
