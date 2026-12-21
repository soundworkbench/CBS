import type {
  BlueprintAcceptanceContract,
  BlueprintBenchmarkSourceType,
  BlueprintClaimedStatus,
  BlueprintEffectiveGateStatus,
  BlueprintEvidenceTier,
  BlueprintFeatureNode,
  BlueprintGateEvaluationOptions,
  BlueprintLeafGateEvaluation,
  BlueprintMetricsSummary,
  BlueprintVerificationStatus,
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

/**
 * 校验标杆/实证截图 URL 安全性：
 * 仅接受站内受控相对路径（单 `/` 开头且非协议相对 `//`）、`https://` 或 `data:image/`，
 * 拒绝 `javascript:`、`http://`、空白字符串及非法协议。
 */
export function isSafeBlueprintImageUrl(url?: string): boolean {
  if (typeof url !== 'string') return false
  const trimmed = url.trim()
  if (trimmed.length === 0) return false
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true
  const lower = trimmed.toLowerCase()
  if (lower.startsWith('data:image/')) return true
  if (lower.startsWith('https://')) {
    try {
      return new URL(trimmed).protocol === 'https:'
    } catch {
      return false
    }
  }
  return false
}

/**
 * 校验外部跳转链接安全性：仅允许合法的 `https://` 链接。
 */
export function isSafeExternalHttpsUrl(url?: string): boolean {
  if (typeof url !== 'string') return false
  const trimmed = url.trim()
  if (!trimmed.toLowerCase().startsWith('https://')) return false
  try {
    return new URL(trimmed).protocol === 'https:'
  } catch {
    return false
  }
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

function isL3EvidenceKind(kind?: string): boolean {
  const normalized = (kind ?? '').trim().toLowerCase()
  return (
    normalized === 'invariant' ||
    normalized === 'mutation' ||
    normalized === 'formal' ||
    normalized.includes('invariant') ||
    normalized.includes('mutation') ||
    normalized.includes('formal')
  )
}

function isL2EvidenceKind(kind?: string): boolean {
  const normalized = (kind ?? '').trim().toLowerCase()
  return normalized !== 'unit'
}

/**
 * 推导原子功能的实证级别（L0–L3）：
 * 优先取显式 node.evidenceTier；否则按 evidences 自动归纳：
 * 无证据 -> L0，含 invariant/mutation/formal -> L3，含 e2e/screenshot/browser/real_driver/audit 或非 unit 有效证据 -> L2，仅 unit -> L1。
 */
export function inferEvidenceTier(node: BlueprintFeatureNode): BlueprintEvidenceTier {
  if (
    node.evidenceTier === 'L0' ||
    node.evidenceTier === 'L1' ||
    node.evidenceTier === 'L2' ||
    node.evidenceTier === 'L3'
  ) {
    return node.evidenceTier
  }
  const evidences = Array.isArray(node.evidences) ? node.evidences : []
  if (evidences.length === 0) return 'L0'
  if (evidences.some(ev => isL3EvidenceKind(ev.kind))) return 'L3'
  if (evidences.some(ev => isL2EvidenceKind(ev.kind))) return 'L2'
  return 'L1'
}

/**
 * 叶子功能验收核验纯函数：
 * 任何声明为 done / verified 的原子功能，必须同时具备完整四段验收契约与真实实证材料，
 * 且未发生源码漂移；L1 仅单测永不亮绿（verificationStatus 一律为 unit_only）。
 */
export function evaluateLeafGateStatus(
  node: BlueprintFeatureNode,
  options?: BlueprintGateEvaluationOptions,
): BlueprintLeafGateEvaluation {
  const claimedStatus: BlueprintClaimedStatus = node.status ?? 'planned'
  const contractResult = evaluateContractCompleteness(node.contract)
  const hasEvidence = Array.isArray(node.evidences) && node.evidences.length > 0
  const evidenceTier = inferEvidenceTier(node)
  const isStale = node.isStale === true
  const isClaimedDone = claimedStatus === 'done' || claimedStatus === 'verified'
  const strictL1Downgrade = options?.strictPstackGate === true || node.evidenceTier === 'L1'

  let effectiveStatus: BlueprintEffectiveGateStatus
  let downgraded = false

  if (isClaimedDone) {
    if (isStale) {
      effectiveStatus = 'needs_evidence'
      downgraded = true
    } else if (!contractResult.complete || !hasEvidence || evidenceTier === 'L0') {
      effectiveStatus = 'needs_evidence'
      downgraded = true
    } else if (evidenceTier === 'L1' && strictL1Downgrade) {
      effectiveStatus = 'needs_evidence'
      downgraded = true
    } else {
      effectiveStatus = 'closed'
    }
  } else if (claimedStatus === 'in_progress') {
    effectiveStatus = 'in_progress'
  } else if (claimedStatus === 'blocked') {
    effectiveStatus = 'blocked'
  } else {
    effectiveStatus = 'planned'
  }

  let verificationStatus: BlueprintVerificationStatus
  if (isStale) {
    verificationStatus = 'stale'
  } else if (!isClaimedDone) {
    verificationStatus = effectiveStatus
  } else if (!contractResult.complete || !hasEvidence || evidenceTier === 'L0') {
    verificationStatus = 'needs_evidence'
  } else if (evidenceTier === 'L1') {
    verificationStatus = 'unit_only'
  } else if (evidenceTier === 'L3') {
    verificationStatus = 'invariant_proven'
  } else {
    verificationStatus = 'closed'
  }

  const benchmarks = node.benchmarks ?? []
  const benchmarkCount = benchmarks.length
  const gen3BenchmarkCount = benchmarks.filter(item => item.era === 'gen3').length
  const benchmarkScreenshotCount = benchmarks.filter(item => isSafeBlueprintImageUrl(item.imageUrl)).length
  const gen3BenchmarkWithScreenshotCount = benchmarks.filter(
    item => item.era === 'gen3' && isSafeBlueprintImageUrl(item.imageUrl),
  ).length
  const benchmarkVisualMet = gen3BenchmarkWithScreenshotCount >= BLUEPRINT_GEN3_BENCHMARK_TARGET
  const benchmarkMet =
    options?.requireBenchmarkScreenshot === true
      ? benchmarkVisualMet
      : gen3BenchmarkCount >= BLUEPRINT_GEN3_BENCHMARK_TARGET

  const compliance = evaluateViewAndTabsCompliance(node)

  return {
    claimedStatus,
    effectiveStatus,
    evidenceTier,
    isStale,
    verificationStatus,
    downgraded,
    hasCompleteContract: contractResult.complete,
    hasEvidence,
    completedContractSections: contractResult.completedSections,
    missingContractSections: contractResult.missingSections,
    benchmarkCount,
    gen3BenchmarkCount,
    benchmarkScreenshotCount,
    gen3BenchmarkWithScreenshotCount,
    benchmarkVisualMet,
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

export function summarizeBlueprintMetrics(
  nodes: readonly BlueprintFeatureNode[],
  options?: BlueprintGateEvaluationOptions,
): BlueprintMetricsSummary {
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
    benchmarkScreenshotCoveredCount: 0,
    benchmarkVisualMetCount: 0,
    viewAndTabsCompliantCount: 0,
    l0Count: 0,
    l1UnitOnlyCount: 0,
    l2RealDriverCount: 0,
    l3InvariantCount: 0,
    staleCount: 0,
  }

  for (const item of leaves) {
    const gate = evaluateLeafGateStatus(item.node, options)
    if (gate.effectiveStatus === 'closed') summary.closedWithEvidence += 1
    else if (gate.effectiveStatus === 'needs_evidence') summary.needsEvidence += 1
    else if (gate.effectiveStatus === 'in_progress') summary.inProgress += 1
    else if (gate.effectiveStatus === 'blocked') summary.blocked += 1
    else summary.planned += 1

    if (gate.evidenceTier === 'L0') summary.l0Count += 1
    else if (gate.evidenceTier === 'L1') summary.l1UnitOnlyCount += 1
    else if (gate.evidenceTier === 'L2') summary.l2RealDriverCount += 1
    else if (gate.evidenceTier === 'L3') summary.l3InvariantCount += 1

    if (gate.isStale) summary.staleCount += 1
    if (gate.downgraded) summary.downgradedCount += 1
    if (gate.hasCompleteContract) summary.completeContractCount += 1
    if (gate.benchmarkCount > 0) summary.benchmarkCoveredCount += 1
    if (gate.benchmarkMet) summary.benchmarkFullyMetCount += 1
    if (gate.benchmarkScreenshotCount > 0) summary.benchmarkScreenshotCoveredCount += 1
    if (gate.benchmarkVisualMet) summary.benchmarkVisualMetCount += 1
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

export function formatVerificationStatusLabel(status: BlueprintVerificationStatus): string {
  switch (status) {
    case 'invariant_proven':
      return '不变式已证'
    case 'closed':
      return '已闭环'
    case 'unit_only':
      return '仅单测（待真机实证）'
    case 'stale':
      return '已漂移待复验'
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

export function formatEvidenceTierLabel(tier: BlueprintEvidenceTier): string {
  switch (tier) {
    case 'L3':
      return 'L3 形式化不变式'
    case 'L2':
      return 'L2 真机实驱'
    case 'L1':
      return 'L1 仅单测'
    case 'L0':
    default:
      return 'L0 无实证'
  }
}

export function formatBenchmarkSourceLabel(sourceType?: BlueprintBenchmarkSourceType): string {
  switch (sourceType) {
    case 'video_frame':
      return '官方视频抽帧'
    case 'live_capture':
      return '真实界面截图'
    case 'official_doc':
      return '官方文档'
    default:
      return ''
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
  if (depth === 2 && !isLeaf) return '三级功能域'
  if (isLeaf) return '四级原子行为'
  return '子功能域'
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

function matchesStatusFilter(
  gate: BlueprintLeafGateEvaluation,
  statusFilter: BlueprintVerificationStatus | 'all',
): boolean {
  if (statusFilter === 'all') return true
  if (statusFilter === 'closed') {
    return gate.verificationStatus === 'closed' || gate.verificationStatus === 'invariant_proven'
  }
  return gate.verificationStatus === statusFilter
}

export function filterBlueprintTree(
  nodes: readonly BlueprintFeatureNode[],
  query: string,
  statusFilter: BlueprintVerificationStatus | 'all',
  options?: BlueprintGateEvaluationOptions,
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
        const matchesStatus = matchesStatusFilter(evaluateLeafGateStatus(node, options), statusFilter)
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
