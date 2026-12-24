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
  outline?: string
  data: T
}

export interface FlattenGridTreeOptions {
  expandAll?: boolean
  maxDepth?: number
  initialDepth?: number
  includeOutline?: boolean
  outlinePrefix?: string
}

export type GridTreeArrowAction =
  | { action: 'expand'; id: string }
  | { action: 'collapse'; id: string }
  | { action: 'focus'; index: number; id: string }
  | { action: 'none' }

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
  const includeOutline = options.includeOutline === true
  const rootPrefix = options.outlinePrefix ?? ''
  const rows: FlatGridTreeRow<T>[] = []
  const activePath = new Set<string>()

  function visit(
    list: readonly GridTreeNode<T>[],
    parentId: string | null,
    depth: number,
    prefix: string,
  ) {
    if (maxDepth !== undefined && depth > maxDepth) return
    let siblingIndex = 0
    for (const node of list) {
      if (activePath.has(node.id)) continue
      siblingIndex += 1
      const outline = includeOutline
        ? (prefix ? `${prefix}.${siblingIndex}` : String(siblingIndex))
        : undefined
      const children = node.children ?? []
      const childCount = children.length
      const hasChildren = childCount > 0
      const canDescend = maxDepth === undefined || depth < maxDepth
      const isExpanded = hasChildren && canDescend && (expandAll || expanded.has(node.id))
      const row: FlatGridTreeRow<T> = {
        id: node.id,
        parentId,
        depth,
        hasChildren,
        childCount,
        isExpanded,
        data: node.data,
      }
      if (outline !== undefined) row.outline = outline
      rows.push(row)
      if (isExpanded) {
        activePath.add(node.id)
        visit(children, node.id, depth + 1, outline ?? '')
        activePath.delete(node.id)
      }
    }
  }

  visit(nodes, null, startDepth, rootPrefix)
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

/**
 * Compute hierarchical 1-based outline numbers (e.g. `1`, `1.1`, `1.2.1`) for every node in the tree.
 * Pure function; never mutates input nodes.
 */
export function computeGridTreeOutlines<T>(
  nodes: readonly GridTreeNode<T>[],
  prefix = '',
): Map<string, string> {
  const outlines = new Map<string, string>()
  const activePath = new Set<string>()
  function walk(list: readonly GridTreeNode<T>[], currentPrefix: string) {
    let index = 0
    for (const node of list) {
      if (activePath.has(node.id)) continue
      index += 1
      const outline = currentPrefix ? `${currentPrefix}.${index}` : String(index)
      outlines.set(node.id, outline)
      if (node.children?.length) {
        activePath.add(node.id)
        walk(node.children, outline)
        activePath.delete(node.id)
      }
    }
  }
  walk(nodes, prefix)
  return outlines
}

/**
 * Find the ancestor trail from a root node down to `targetId` (inclusive).
 * Returns `null` if `targetId` is not found in the tree.
 */
export function findGridTreeTrail<T>(
  nodes: readonly GridTreeNode<T>[],
  targetId: string,
): GridTreeNode<T>[] | null {
  const activePath = new Set<string>()
  function walk(list: readonly GridTreeNode<T>[]): GridTreeNode<T>[] | null {
    for (const node of list) {
      if (activePath.has(node.id)) continue
      if (node.id === targetId) return [node]
      if (node.children?.length) {
        activePath.add(node.id)
        const sub = walk(node.children)
        activePath.delete(node.id)
        if (sub) return [node, ...sub]
      }
    }
    return null
  }
  return walk(nodes)
}

/**
 * Resolve keyboard ArrowRight / ArrowLeft tree navigation on flattened rows:
 * - ArrowRight: expand collapsed branch, or move focus to first child when already expanded.
 * - ArrowLeft: collapse expanded branch, or move focus to parent row when collapsed/leaf.
 */
export function resolveGridTreeArrowNavigation<T>(
  rows: readonly Pick<FlatGridTreeRow<T>, 'id' | 'parentId' | 'hasChildren' | 'isExpanded'>[],
  currentIndex: number,
  key: 'ArrowRight' | 'ArrowLeft',
): GridTreeArrowAction {
  if (currentIndex < 0 || currentIndex >= rows.length) return { action: 'none' }
  const row = rows[currentIndex]!
  if (key === 'ArrowRight') {
    if (row.hasChildren && !row.isExpanded) {
      return { action: 'expand', id: row.id }
    }
    if (row.hasChildren && row.isExpanded && currentIndex + 1 < rows.length) {
      return { action: 'focus', index: currentIndex + 1, id: rows[currentIndex + 1]!.id }
    }
    return { action: 'none' }
  }
  if (row.hasChildren && row.isExpanded) {
    return { action: 'collapse', id: row.id }
  }
  if (row.parentId != null) {
    const parentIndex = rows.findIndex(entry => entry.id === row.parentId)
    if (parentIndex >= 0) {
      return { action: 'focus', index: parentIndex, id: row.parentId }
    }
  }
  return { action: 'none' }
}
