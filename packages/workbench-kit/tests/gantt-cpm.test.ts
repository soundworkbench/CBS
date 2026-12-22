import { expect, it } from 'vitest'
import { computeCriticalPath, type GanttDependency, type GanttDependencyType, type GanttItem } from '@soundworkbench/workbench-kit'

function task(id: string, days: number, ...dependsOn: string[]): GanttItem {
  return { id, title: id, start: '2026-01-01', end: `2026-01-${String(days).padStart(2, '0')}`, dependsOn }
}

// The one-day independent task exposes project finish via its float.
it.each<[GanttDependencyType, number, number]>([
  ['FS', 2, 9], ['SS', 3, 6], ['FF', 2, 6], ['SF', 6, 6], ['FS', -1, 6], ['SS', 2.5, 5.5],
])('applies %s with lag %s in the forward and backward passes', (type, lagDays, finish) => {
  const dependency: GanttDependency = { fromId: 'a', toId: 'b', type, lagDays }
  const result = computeCriticalPath([task('b', 3), task('a', 4), task('other', 1)], [dependency])
  expect(result.hasCycle).toBe(false)
  expect(result.totalFloat).toEqual(new Map([['a', 0], ['b', 0], ['other', finish - 1]]))
  expect(result.criticalNodeIds).toEqual(new Set(['a', 'b']))
  expect(result.criticalEdgeKeys).toEqual(new Set([result.edges[0]!.key]))
})

it('normalizes both inputs and excludes loose edges between critical tasks', () => {
  const items = [
    { ...task('gate', 1, 'long', 'short', 'missing'), kind: 'milestone' as const },
    task('long', 5, 'a', 'a'), task('short', 2, 'a'), task('a', 2), task('other', 1),
  ]
  const result = computeCriticalPath(items, [
    { id: 'first', fromId: 'a', toId: 'long', type: 'FS', lagDays: 0 },
    { fromId: 'a', toId: 'gate' }, { fromId: 'a', toId: 'missing' },
    { fromId: 'a', toId: 'long', type: 'SS' },
  ])
  expect(result.edges).toHaveLength(6)
  expect(result.totalFloat.get('short')).toBe(3)
  expect(result.totalFloat.get('other')).toBe(6)
  expect(result.criticalNodeIds).toEqual(new Set(['gate', 'long', 'a']))
  expect(result.edges.filter(edge => result.criticalEdgeKeys.has(edge.key))).toEqual([
    expect.objectContaining({ id: 'first' }),
    expect.objectContaining({ fromId: 'long', toId: 'gate' }),
  ])
})

it('keeps both equally long branches critical across leap day', () => {
  const items = [task('a', 3), { ...task('b', 1), start: '2024-02-28', end: '2024-03-01' }, task('c', 1, 'a', 'b')]
  const result = computeCriticalPath(items)
  expect(result.criticalNodeIds.size).toBe(3)
  expect(result.criticalEdgeKeys.size).toBe(2)
})

it('returns no partial schedule on a cycle or self-dependency', () => {
  for (const cycle of [[task('a', 2, 'b'), task('b', 1, 'a')], [task('a', 2, 'a')]]) {
    const result = computeCriticalPath([task('other', 4), ...cycle])
    expect(result.hasCycle).toBe(true)
    expect(result.totalFloat.size).toBe(0)
    expect(result.criticalNodeIds.size).toBe(0)
    expect(result.criticalEdgeKeys.size).toBe(0)
  }
})
