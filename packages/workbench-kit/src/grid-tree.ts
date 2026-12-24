export interface GridTreeNode<T = unknown> {
  id: string
  data: T
  children?: readonly GridTreeNode<T>[]
}

export interface FlatGridTreeRow<T = unknown> {
  id: string
  parentId: string | null
  depth: number
  hasChildren: boolean
  childCount: number
  isExpanded: boolean
  data: T
}

export interface FlattenGridTreeOptions {
  expandAll?: boolean
  maxDepth?: number
  initialDepth?: number
}

export interface GridTreeRollupNode<T = unknown, V = number> {
  id: string
  data: T
  value: V
  children?: readonly GridTreeRollupNode<T, V>[]
}

export type GridTreePredicate<T = unknown> = (node: GridTreeNode<T>, depth: number) => boolean

export type GridTreeRollupFn<T = unknown, V = number> = (
  node: GridTreeNode<T>,
  childValues: readonly V[],
  depth: number,
) => V

function toIdSet(ids: ReadonlySet<string> | readonly string[] | undefined): ReadonlySet<string> {
  if (!ids) return new Set<string>()
  return ids instanceof Set ? ids : new Set(ids)
}

/**
 * Flatten an arbitrary multi-level tree into display rows respecting expanded node IDs.
 * Pure function with zero side effects; never mutates input nodes.
 */
export function flattenGridTree<T>(
  nodes: readonly GridTreeNode<T>[],
  expandedIds?: ReadonlySet<string> | readonly string[],
  options: FlattenGridTreeOptions = {},
): FlatGridTreeRow<T>[] {
  if (nodes.length === 0) return []
  const expanded = toIdSet(expandedIds)
  const expandAll = options.expandAll === true
  const maxDepth = options.maxDepth
  const startDepth = options.initialDepth ?? 0
  const rows: FlatGridTreeRow<T>[] = []
  const activePath = new Set<string>()

  function visit(list: readonly GridTreeNode<T>[], parentId: string | null, depth: number) {
    if (maxDepth !== undefined && depth > maxDepth) return
    for (const node of list) {
      if (activePath.has(node.id)) continue
      const children = node.children ?? []
      const childCount = children.length
      const hasChildren = childCount > 0
      const canDescend = maxDepth === undefined || depth < maxDepth
      const isExpanded = hasChildren && canDescend && (expandAll || expanded.has(node.id))
      rows.push({
        id: node.id,
        parentId,
        depth,
        hasChildren,
        childCount,
        isExpanded,
        data: node.data,
      })
      if (isExpanded) {
        activePath.add(node.id)
        visit(children, node.id, depth + 1)
        activePath.delete(node.id)
      }
    }
  }

  visit(nodes, null, startDepth)
  return rows
}

/**
 * Filter tree nodes by predicate while preserving every ancestor on the path to matched nodes.
 * Pure function; returns new node objects and never mutates input nodes.
 */
export function filterGridTree<T>(
  nodes: readonly GridTreeNode<T>[],
  predicate: GridTreePredicate<T>,
): GridTreeNode<T>[] {
  if (nodes.length === 0) return []

  function walk(list: readonly GridTreeNode<T>[], depth: number): GridTreeNode<T>[] {
    const kept: GridTreeNode<T>[] = []
    for (const node of list) {
      const nextChildren = node.children?.length ? walk(node.children, depth + 1) : []
      if (predicate(node, depth) || nextChildren.length > 0) {
        kept.push(
          nextChildren.length > 0
            ? { id: node.id, data: node.data, children: nextChildren }
            : { id: node.id, data: node.data },
        )
      }
    }
    return kept
  }

  return walk(nodes, 0)
}

/**
 * Recursively roll up values bottom-up across the tree (e.g. BOM quantity * unit price).
 * Pure function; returns a parallel tree with computed `value` on each node without mutating inputs.
 */
export function rollupGridTree<T, V = number>(
  nodes: readonly GridTreeNode<T>[],
  computeValue: GridTreeRollupFn<T, V>,
): GridTreeRollupNode<T, V>[] {
  if (nodes.length === 0) return []

  function walk(list: readonly GridTreeNode<T>[], depth: number): GridTreeRollupNode<T, V>[] {
    return list.map(node => {
      const rolledChildren = node.children?.length ? walk(node.children, depth + 1) : undefined
      const childValues = rolledChildren ? rolledChildren.map(child => child.value) : []
      const value = computeValue(node, childValues, depth)
      return rolledChildren
        ? { id: node.id, data: node.data, value, children: rolledChildren }
        : { id: node.id, data: node.data, value }
    })
  }

  return walk(nodes, 0)
}

/**
 * Collect IDs of all branch nodes that have at least one child (useful for expand-all or post-filter expansion).
 */
export function collectGridTreeExpandableIds<T>(nodes: readonly GridTreeNode<T>[]): string[] {
  const ids: string[] = []
  function walk(list: readonly GridTreeNode<T>[]) {
    for (const node of list) {
      if (node.children && node.children.length > 0) {
        ids.push(node.id)
        walk(node.children)
      }
    }
  }
  walk(nodes)
  return ids
}
