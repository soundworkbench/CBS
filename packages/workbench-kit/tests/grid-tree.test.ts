import { describe, expect, it } from 'vitest'
import {
  collectGridTreeExpandableIds,
  computeGridTreeOutlines,
  filterGridTree,
  findGridTreeTrail,
  flattenGridTree,
  resolveGridTreeArrowNavigation,
  rollupGridTree,
  type GridTreeNode,
} from '../src/grid-tree'

interface BomPart {
  code: string
  name: string
  qty: number
  unitPrice: number
}

function makeBomTree(): GridTreeNode<BomPart>[] {
  return [
    {
      id: 'asm-1',
      data: { code: 'ASM-001', name: '主控整机', qty: 1, unitPrice: 0 },
      children: [
        {
          id: 'sub-1',
          data: { code: 'SUB-010', name: '电源模组', qty: 2, unitPrice: 0 },
          children: [
            { id: 'part-1', data: { code: 'IC-101', name: '降压芯片', qty: 3, unitPrice: 12 } },
            { id: 'part-2', data: { code: 'CAP-202', name: '固态电容', qty: 4, unitPrice: 2.5 } },
          ],
        },
        {
          id: 'sub-2',
          data: { code: 'SUB-020', name: '外壳组件', qty: 1, unitPrice: 0 },
          children: [
            { id: 'part-3', data: { code: 'ALU-301', name: '铝合金前壳', qty: 1, unitPrice: 45 } },
          ],
        },
      ],
    },
    {
      id: 'doc-1',
      data: { code: 'DOC-001', name: '装箱清单', qty: 1, unitPrice: 1.5 },
    },
  ]
}

describe('grid-tree pure engine', () => {
  it('handles empty trees cleanly across all operations', () => {
    expect(flattenGridTree([], new Set(['a']))).toEqual([])
    expect(filterGridTree([], () => true)).toEqual([])
    expect(rollupGridTree([], () => 0)).toEqual([])
    expect(collectGridTreeExpandableIds([])).toEqual([])
  })

  it('flattens multi-level trees according to expandedIds and hides descendants of collapsed parents', () => {
    const tree = makeBomTree()

    // Collapsed by default: only root nodes visible
    const collapsed = flattenGridTree(tree, new Set())
    expect(collapsed.map(r => [r.id, r.parentId, r.depth, r.hasChildren, r.childCount, r.isExpanded])).toEqual([
      ['asm-1', null, 0, true, 2, false],
      ['doc-1', null, 0, false, 0, false],
    ])

    // Expanding a grandchild while its parent is collapsed must NOT reveal the grandchild
    const hiddenGrandchild = flattenGridTree(tree, ['sub-1'])
    expect(hiddenGrandchild.map(r => r.id)).toEqual(['asm-1', 'doc-1'])

    // Expanding asm-1 and sub-1 reveals depth 0, 1, 2 while keeping sub-2 collapsed
    const partial = flattenGridTree(tree, new Set(['asm-1', 'sub-1']))
    expect(partial.map(r => ({
      id: r.id,
      parentId: r.parentId,
      depth: r.depth,
      hasChildren: r.hasChildren,
      childCount: r.childCount,
      isExpanded: r.isExpanded,
      code: r.data.code,
    }))).toEqual([
      { id: 'asm-1', parentId: null, depth: 0, hasChildren: true, childCount: 2, isExpanded: true, code: 'ASM-001' },
      { id: 'sub-1', parentId: 'asm-1', depth: 1, hasChildren: true, childCount: 2, isExpanded: true, code: 'SUB-010' },
      { id: 'part-1', parentId: 'sub-1', depth: 2, hasChildren: false, childCount: 0, isExpanded: false, code: 'IC-101' },
      { id: 'part-2', parentId: 'sub-1', depth: 2, hasChildren: false, childCount: 0, isExpanded: false, code: 'CAP-202' },
      { id: 'sub-2', parentId: 'asm-1', depth: 1, hasChildren: true, childCount: 1, isExpanded: false, code: 'SUB-020' },
      { id: 'doc-1', parentId: null, depth: 0, hasChildren: false, childCount: 0, isExpanded: false, code: 'DOC-001' },
    ])
  })

  it('supports expandAll, maxDepth and initialDepth options', () => {
    const tree = makeBomTree()
    const all = flattenGridTree(tree, undefined, { expandAll: true })
    expect(all.map(r => r.id)).toEqual(['asm-1', 'sub-1', 'part-1', 'part-2', 'sub-2', 'part-3', 'doc-1'])

    const capped = flattenGridTree(tree, undefined, { expandAll: true, maxDepth: 1 })
    expect(capped.map(r => [r.id, r.depth, r.isExpanded])).toEqual([
      ['asm-1', 0, true],
      ['sub-1', 1, false],
      ['sub-2', 1, false],
      ['doc-1', 0, false],
    ])

    const shifted = flattenGridTree(tree, new Set(['asm-1']), { initialDepth: 1 })
    expect(shifted.map(r => [r.id, r.depth])).toEqual([
      ['asm-1', 1],
      ['sub-1', 2],
      ['sub-2', 2],
      ['doc-1', 1],
    ])
  })

  it('filters deep leaves while preserving full ancestor paths and without mutating input', () => {
    const tree = makeBomTree()
    const snapshot = structuredClone(tree)

    const matchedLeaf = filterGridTree(tree, node => node.data.name.includes('电容'))
    expect(matchedLeaf).toEqual([
      {
        id: 'asm-1',
        data: tree[0]!.data,
        children: [
          {
            id: 'sub-1',
            data: tree[0]!.children![0]!.data,
            children: [
              { id: 'part-2', data: tree[0]!.children![0]!.children![1]!.data },
            ],
          },
        ],
      },
    ])
    expect(collectGridTreeExpandableIds(matchedLeaf)).toEqual(['asm-1', 'sub-1'])

    // Unmatched keyword yields empty array
    expect(filterGridTree(tree, node => node.data.name.includes('不存在的料号'))).toEqual([])

    // Original tree remains completely untouched
    expect(tree).toEqual(snapshot)
  })

  it('rolls up BOM costs bottom-up without mutating original nodes', () => {
    const tree = makeBomTree()
    const snapshot = structuredClone(tree)

    // sub-1 = qty 2 * (3*12 + 4*2.5) = 2 * (36 + 10) = 92
    // sub-2 = qty 1 * (1*45) = 45
    // asm-1 = qty 1 * (92 + 45) = 137
    // doc-1 = 1 * 1.5 = 1.5
    const rolled = rollupGridTree(tree, (node, childValues) => {
      if (childValues.length === 0) return node.data.qty * node.data.unitPrice
      const subtotal = childValues.reduce((sum, value) => sum + value, 0)
      return subtotal * node.data.qty
    })

    expect(rolled[0]!.value).toBe(137)
    expect(rolled[0]!.children![0]!.value).toBe(92)
    expect(rolled[0]!.children![0]!.children![0]!.value).toBe(36)
    expect(rolled[0]!.children![0]!.children![1]!.value).toBe(10)
    expect(rolled[0]!.children![1]!.value).toBe(45)
    expect(rolled[1]!.value).toBe(1.5)
    expect(tree).toEqual(snapshot)
  })

  it('computes hierarchical 1-based outline numbers via computeGridTreeOutlines and flattenGridTree', () => {
    const tree = makeBomTree()
    const outlines = computeGridTreeOutlines(tree)
    expect(Object.fromEntries(outlines)).toEqual({
      'asm-1': '1',
      'sub-1': '1.1',
      'part-1': '1.1.1',
      'part-2': '1.1.2',
      'sub-2': '1.2',
      'part-3': '1.2.1',
      'doc-1': '2',
    })

    const prefixed = computeGridTreeOutlines(tree, '3')
    expect(prefixed.get('asm-1')).toBe('3.1')
    expect(prefixed.get('part-1')).toBe('3.1.1.1')

    const flatWithOutline = flattenGridTree(tree, new Set(['asm-1', 'sub-1']), { includeOutline: true })
    expect(flatWithOutline.map(r => [r.id, r.outline])).toEqual([
      ['asm-1', '1'],
      ['sub-1', '1.1'],
      ['part-1', '1.1.1'],
      ['part-2', '1.1.2'],
      ['sub-2', '1.2'],
      ['doc-1', '2'],
    ])
  })

  it('finds full ancestor trail for focusRootId via findGridTreeTrail', () => {
    const tree = makeBomTree()
    expect(findGridTreeTrail(tree, 'asm-1')?.map(n => n.id)).toEqual(['asm-1'])
    expect(findGridTreeTrail(tree, 'part-2')?.map(n => n.id)).toEqual(['asm-1', 'sub-1', 'part-2'])
    expect(findGridTreeTrail(tree, 'missing-id')).toBeNull()
  })

  it('resolves ArrowRight and ArrowLeft keyboard navigation transitions accurately', () => {
    const tree = makeBomTree()
    // asm-1 expanded, sub-1 expanded, sub-2 collapsed
    const rows = flattenGridTree(tree, new Set(['asm-1', 'sub-1']))
    // Order: [0: asm-1 (exp), 1: sub-1 (exp), 2: part-1 (leaf), 3: part-2 (leaf), 4: sub-2 (col), 5: doc-1 (leaf)]

    // ArrowRight on collapsed branch -> expand
    expect(resolveGridTreeArrowNavigation(rows, 4, 'ArrowRight')).toEqual({ action: 'expand', id: 'sub-2' })
    // ArrowRight on expanded branch -> focus first child
    expect(resolveGridTreeArrowNavigation(rows, 0, 'ArrowRight')).toEqual({ action: 'focus', index: 1, id: 'sub-1' })
    // ArrowRight on leaf -> none
    expect(resolveGridTreeArrowNavigation(rows, 2, 'ArrowRight')).toEqual({ action: 'none' })

    // ArrowLeft on expanded branch -> collapse
    expect(resolveGridTreeArrowNavigation(rows, 1, 'ArrowLeft')).toEqual({ action: 'collapse', id: 'sub-1' })
    // ArrowLeft on leaf -> jump to parent
    expect(resolveGridTreeArrowNavigation(rows, 3, 'ArrowLeft')).toEqual({ action: 'focus', index: 1, id: 'sub-1' })
    // ArrowLeft on collapsed child branch -> jump to parent
    expect(resolveGridTreeArrowNavigation(rows, 4, 'ArrowLeft')).toEqual({ action: 'focus', index: 0, id: 'asm-1' })
    // ArrowLeft on root leaf -> none
    expect(resolveGridTreeArrowNavigation(rows, 5, 'ArrowLeft')).toEqual({ action: 'none' })
  })
})
