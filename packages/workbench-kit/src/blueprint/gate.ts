import type {
  BlueprintAcceptanceContract,
  BlueprintClaimedStatus,
  BlueprintEffectiveGateStatus,
  BlueprintFeatureNode,
  BlueprintLeafGateEvaluation,
  BlueprintMetricsSummary,
  FlattenedBlueprintNode,
} from './types'

export const BLUEPRINT_GEN3_BENCHMARK_TARGET = 2
export const BLUEPRINT_MAX_TABS = 4
export const BLUEPRINT_MAX_TAB_HAN_CHARS = 5

const CONTRACT_SECTION_LABELS: ReadonlyArray<{
  key: keyof BlueprintAcceptanceContract
  label: string
}> = [
  { key: 'observableBehaviors', label: '可观测行为子项' },
  { key: 'userEntrypoints', label: '全部用户入口' },
  { key: 'preconditionsAndSteps', label: '前置条件与可执行验收步骤' },
  { key: 'knownPitfallsAndRedlines', label: '已知陷阱与防回归红线' },
]

function hasNonEmptyItems(items?: readonly string[]): boolean {
  return Array.isArray(items) && items.some(item => item.trim().length > 0)
}

export function evaluateContractCompleteness(contract?: BlueprintAcceptanceContract): {
  complete: boolean
  completedSections: number
  missingSections: string[]
} {
  const missingSections: string[] = []
  let completedSections = 0
  for (const section of CONTRACT_SECTION_LABELS) {
    if (hasNonEmptyItems(contract?.[section.key])) {
      completedSections += 1
    } else {
      missingSections.push(section.label)
    }
  }
  return {
    complete: missingSections.length === 0,
    completedSections,
    missingSections,
  }
}

export function evaluateViewAndTabsCompliance(node: BlueprintFeatureNode): {
  compliant: boolean
  issues: string[]
} {
  const issues: string[] = []
  if (!node.viewForm || node.viewForm.trim().length === 0) {
    issues.push('缺少视图形态声明')
  }
  const tabs = node.tabs ?? []
  if (tabs.length > BLUEPRINT_MAX_TABS) {
    issues.push(`页签数量超出上限（${tabs.length}/${BLUEPRINT_MAX_TABS}）`)
  }
  for (const tab of tabs) {
    const hanCount = (tab.match(/\p{Script=Han}/gu) ?? []).length
    if (hanCount > BLUEPRINT_MAX_TAB_HAN_CHARS) {
      issues.push(`页签「${tab}」超过 ${BLUEPRINT_MAX_TAB_HAN_CHARS} 个汉字`)
    }
  }
  return {
    compliant: issues.length === 0,
    issues,
  }
}

/**
 * 叶子功能验收核验纯函数：
 * 任何声明为 done / verified 的原子功能，必须同时具备完整四段验收契约与至少一条真实实证材料，
 * 否则强制降级为 needs_evidence（待补实证）。
 */
export function evaluateLeafGateStatus(node: BlueprintFeatureNode): BlueprintLeafGateEvaluation {
  const claimedStatus: BlueprintClaimedStatus = node.status ?? 'planned'
  const contractResult = evaluateContractCompleteness(node.contract)
  const hasEvidence = Array.isArray(node.evidences) && node.evidences.length > 0

  let effectiveStatus: BlueprintEffectiveGateStatus
  let downgraded = false

  if (claimedStatus === 'done' || claimedStatus === 'verified') {
    if (contractResult.complete && hasEvidence) {
      effectiveStatus = 'closed'
    } else {
      effectiveStatus = 'needs_evidence'
      downgraded = true
    }
  } else if (claimedStatus === 'in_progress') {
    effectiveStatus = 'in_progress'
  } else if (claimedStatus === 'blocked') {
    effectiveStatus = 'blocked'
  } else {
    effectiveStatus = 'planned'
  }

  const benchmarks = node.benchmarks ?? []
  const benchmarkCount = benchmarks.length
  const gen3BenchmarkCount = benchmarks.filter(item => item.era === 'gen3').length
  const benchmarkMet = gen3BenchmarkCount >= BLUEPRINT_GEN3_BENCHMARK_TARGET

  const compliance = evaluateViewAndTabsCompliance(node)

  return {
    claimedStatus,
    effectiveStatus,
    downgraded,
    hasCompleteContract: contractResult.complete,
    hasEvidence,
    completedContractSections: contractResult.completedSections,
    missingContractSections: contractResult.missingSections,
    benchmarkCount,
    gen3BenchmarkCount,
    benchmarkMet,
    viewAndTabsCompliant: compliance.compliant,
    complianceIssues: compliance.issues,
  }
}

export function flattenBlueprintTree(nodes: readonly BlueprintFeatureNode[]): FlattenedBlueprintNode[] {
  const result: FlattenedBlueprintNode[] = []

  function walk(
    list: readonly BlueprintFeatureNode[],
    depth: number,
    parentId: string | null,
    ancestorIds: string[],
    pathTitles: string[],
  ) {
    const siblingIds = list.map(item => item.id)
    for (const node of list) {
      const children = node.children ?? []
      const isLeaf = children.length === 0
      const nextPath = [...pathTitles, node.title]
      result.push({
        node,
        depth,
        parentId,
        ancestorIds,
        pathTitles: nextPath,
        isLeaf,
        siblingIds,
      })
      if (!isLeaf) {
        walk(children, depth + 1, node.id, [...ancestorIds, node.id], nextPath)
      }
    }
  }

  walk(nodes, 0, null, [], [])
  return result
}

export function summarizeBlueprintMetrics(nodes: readonly BlueprintFeatureNode[]): BlueprintMetricsSummary {
  const flat = flattenBlueprintTree(nodes)
  const leaves = flat.filter(item => item.isLeaf)

  const summary: BlueprintMetricsSummary = {
    totalLeaves: leaves.length,
    closedWithEvidence: 0,
    needsEvidence: 0,
    inProgress: 0,
    planned: 0,
    blocked: 0,
    downgradedCount: 0,
    completeContractCount: 0,
    benchmarkCoveredCount: 0,
    benchmarkFullyMetCount: 0,
    viewAndTabsCompliantCount: 0,
  }

  for (const item of leaves) {
    const gate = evaluateLeafGateStatus(item.node)
    if (gate.effectiveStatus === 'closed') summary.closedWithEvidence += 1
    else if (gate.effectiveStatus === 'needs_evidence') summary.needsEvidence += 1
    else if (gate.effectiveStatus === 'in_progress') summary.inProgress += 1
    else if (gate.effectiveStatus === 'blocked') summary.blocked += 1
    else summary.planned += 1

    if (gate.downgraded) summary.downgradedCount += 1
    if (gate.hasCompleteContract) summary.completeContractCount += 1
    if (gate.benchmarkCount > 0) summary.benchmarkCoveredCount += 1
    if (gate.benchmarkMet) summary.benchmarkFullyMetCount += 1
    if (gate.viewAndTabsCompliant) summary.viewAndTabsCompliantCount += 1
  }

  return summary
}

export function formatGateStatusLabel(status: BlueprintEffectiveGateStatus): string {
  switch (status) {
    case 'closed':
      return '已闭环'
    case 'needs_evidence':
      return '待补实证'
    case 'in_progress':
      return '进行中'
    case 'blocked':
      return '受阻'
    case 'planned':
    default:
      return '规划中'
  }
}

export function formatBenchmarkBadge(evalResult: BlueprintLeafGateEvaluation): string {
  if (evalResult.benchmarkMet) {
    return `云原生 ${evalResult.gen3BenchmarkCount}/${BLUEPRINT_GEN3_BENCHMARK_TARGET} 达标`
  }
  if (evalResult.benchmarkCount > 0) {
    return `云原生 ${evalResult.gen3BenchmarkCount}/${BLUEPRINT_GEN3_BENCHMARK_TARGET}（共 ${evalResult.benchmarkCount}）`
  }
  return '未补齐'
}

export function formatLevelBadge(depth: number, isLeaf: boolean): string {
  if (depth === 0) return '一级业务域'
  if (depth === 1 && !isLeaf) return '二级模块'
  if (isLeaf) return '原子功能'
  return '子模块'
}

function nodeMatchesQuery(node: BlueprintFeatureNode, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true
  const haystack = [
    node.title,
    node.summary ?? '',
    node.viewForm ?? '',
    ...(node.tabs ?? []),
    ...(node.contract?.observableBehaviors ?? []),
    ...(node.contract?.userEntrypoints ?? []),
    ...(node.contract?.preconditionsAndSteps ?? []),
    ...(node.contract?.knownPitfallsAndRedlines ?? []),
  ]
    .join(' ')
    .toLowerCase()
  return haystack.includes(normalizedQuery)
}

export function filterBlueprintTree(
  nodes: readonly BlueprintFeatureNode[],
  query: string,
  statusFilter: BlueprintEffectiveGateStatus | 'all',
): BlueprintFeatureNode[] {
  const normalizedQuery = query.trim().toLowerCase()
  const hasFilter = normalizedQuery.length > 0 || statusFilter !== 'all'
  if (!hasFilter) return [...nodes]

  function filterList(list: readonly BlueprintFeatureNode[]): BlueprintFeatureNode[] {
    const kept: BlueprintFeatureNode[] = []
    for (const node of list) {
      const children = node.children ?? []
      const isLeaf = children.length === 0
      if (isLeaf) {
        const matchesQuery = nodeMatchesQuery(node, normalizedQuery)
        const matchesStatus =
          statusFilter === 'all' || evaluateLeafGateStatus(node).effectiveStatus === statusFilter
        if (matchesQuery && matchesStatus) {
          kept.push(node)
        }
      } else {
        const filteredChildren = filterList(children)
        const selfMatchesQuery = normalizedQuery.length > 0 && nodeMatchesQuery(node, normalizedQuery)
        if (filteredChildren.length > 0) {
          kept.push({ ...node, children: filteredChildren })
        } else if (selfMatchesQuery && statusFilter === 'all') {
          kept.push(node)
        }
      }
    }
    return kept
  }

  return filterList(nodes)
}
