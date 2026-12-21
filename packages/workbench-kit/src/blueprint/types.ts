export type BlueprintTabId = 'overview' | 'map' | 'architecture'

export type BlueprintClaimedStatus = 'done' | 'verified' | 'in_progress' | 'planned' | 'blocked'

export type BlueprintEffectiveGateStatus = 'closed' | 'needs_evidence' | 'in_progress' | 'planned' | 'blocked'

export type BlueprintEvidenceTier = 'L0' | 'L1' | 'L2' | 'L3'

export type BlueprintVerificationStatus =
  | 'invariant_proven'
  | 'closed'
  | 'unit_only'
  | 'stale'
  | 'needs_evidence'
  | 'in_progress'
  | 'planned'
  | 'blocked'

export interface BlueprintEntryCoverage {
  page?: string
  drawer?: string
  detail?: string
  mcp?: string
  sync?: string
}

export interface BlueprintPersonaCheck {
  persona: 'admin' | 'member' | 'anonymous_or_denied' | string
  label?: string
  expected: string
  actual?: string
  passed?: boolean
}

export interface BlueprintGateEvaluationOptions {
  strictPstackGate?: boolean
  requireBenchmarkScreenshot?: boolean
}

export type BlueprintBenchmarkEra = 'gen1' | 'gen2' | 'gen3'

export type BlueprintBenchmarkSourceType = 'video_frame' | 'live_capture' | 'official_doc'

export interface BlueprintBenchmarkEvidence {
  id: string
  era: BlueprintBenchmarkEra
  product: string
  summary: string
  imageUrl?: string
  caption?: string
  referenceUrl?: string
  sourceType?: BlueprintBenchmarkSourceType
  timestamp?: string
  videoUrl?: string
  capturedAt?: string
}

export interface BlueprintAcceptanceContract {
  /** 第一段：可观测行为子项 */
  observableBehaviors: string[]
  /** 第二段：全部用户入口 */
  userEntrypoints: string[]
  /** 第三段：前置条件与可执行验收步骤 */
  preconditionsAndSteps: string[]
  /** 第四段：已知陷阱与防回归红线 */
  knownPitfallsAndRedlines: string[]
}

export interface BlueprintVerificationEvidence {
  id: string
  title: string
  kind?: 'e2e' | 'screenshot' | 'unit' | 'audit' | 'log' | string
  summary?: string
  verifiedAt?: string
  imageUrl?: string
  artifactRef?: string
}

export interface BlueprintFeatureNode {
  id: string
  title: string
  summary?: string
  viewForm?: string
  tabs?: string[]
  status?: BlueprintClaimedStatus
  evidenceTier?: BlueprintEvidenceTier
  verifiedCommit?: string
  coveredPaths?: string[]
  isStale?: boolean
  entryCoverage?: BlueprintEntryCoverage
  personaMatrix?: BlueprintPersonaCheck[]
  contract?: BlueprintAcceptanceContract
  evidences?: BlueprintVerificationEvidence[]
  benchmarks?: BlueprintBenchmarkEvidence[]
  children?: BlueprintFeatureNode[]
}

export interface BlueprintDomainNode {
  id: string
  title: string
  subtitle?: string
  category?: string
}

export interface BlueprintDomainRelation {
  from: string
  to: string
  label?: string
}

export interface BlueprintArchitectureLayer {
  id: string
  name: string
  responsibility: string
  components: string[]
  boundaryNote?: string
}

export interface BlueprintStateTransition {
  from: string
  to: string
  trigger: string
  guard: string
}

export interface BlueprintStateMachineSpec {
  id: string
  objectName: string
  description?: string
  states: string[]
  transitions: BlueprintStateTransition[]
  invariants: string[]
}

export interface BlueprintDataBoundarySpec {
  id: string
  objectName: string
  singleSourceOfTruth: string
  readonlyConsumers: string[]
  contract: string
}

export interface BlueprintPermissionMatrixRow {
  role: string
  objectName: string
  read: string
  write: string
  approve: string
  export: string
  personalApi: string
}

export interface BlueprintPermissionMatrixSpec {
  rows: BlueprintPermissionMatrixRow[]
  securityGuards: string[]
}

export interface BlueprintQualityBaselineSpec {
  id: string
  dimension: string
  targetOrRule: string
  fallbackOrRollback: string
}

export interface BlueprintAdrSpec {
  id: string
  topic: string
  decision: string
  rejectedAlternatives: string
}

export interface BlueprintArchitectureSpec {
  /** 1. 四层单一底座分层 */
  layers?: BlueprintArchitectureLayer[]
  /** 2. 核心领域对象与关键状态机（含不变式） */
  stateMachines?: BlueprintStateMachineSpec[]
  /** 3. 跨工作台单源正本与数据流边界 */
  dataBoundaries?: BlueprintDataBoundarySpec[]
  /** 4. 角色权限矩阵与公私隔离护栏 */
  permissionMatrix?: BlueprintPermissionMatrixSpec
  /** 5. 质量底线、失败降级与回退基线 */
  qualityBaselines?: BlueprintQualityBaselineSpec[]
  /** 6. 关键架构决策记录（ADR）与明确裁剪红线 */
  adrs?: BlueprintAdrSpec[]
  trimmed?: string[]
}

export interface BlueprintWorkbenchSpec {
  id: string
  title: string
  subtitle?: string
  updatedAt?: string
  gatePolicy?: 'legacy' | 'pstack-v2'
  domainNodes?: BlueprintDomainNode[]
  domainRelations?: BlueprintDomainRelation[]
  nodes: BlueprintFeatureNode[]
  architecture?: BlueprintArchitectureSpec
}

export interface BlueprintLeafGateEvaluation {
  claimedStatus: BlueprintClaimedStatus
  effectiveStatus: BlueprintEffectiveGateStatus
  evidenceTier: BlueprintEvidenceTier
  isStale: boolean
  verificationStatus: BlueprintVerificationStatus
  downgraded: boolean
  hasCompleteContract: boolean
  hasEvidence: boolean
  completedContractSections: number
  missingContractSections: string[]
  benchmarkCount: number
  gen3BenchmarkCount: number
  benchmarkScreenshotCount: number
  gen3BenchmarkWithScreenshotCount: number
  benchmarkVisualMet: boolean
  benchmarkMet: boolean
  viewAndTabsCompliant: boolean
  complianceIssues: string[]
}

export interface BlueprintMetricsSummary {
  totalLeaves: number
  closedWithEvidence: number
  needsEvidence: number
  inProgress: number
  planned: number
  blocked: number
  downgradedCount: number
  completeContractCount: number
  benchmarkCoveredCount: number
  benchmarkFullyMetCount: number
  benchmarkScreenshotCoveredCount: number
  benchmarkVisualMetCount: number
  viewAndTabsCompliantCount: number
  l0Count: number
  l1UnitOnlyCount: number
  l2RealDriverCount: number
  l3InvariantCount: number
  staleCount: number
}

export interface FlattenedBlueprintNode {
  node: BlueprintFeatureNode
  depth: number
  parentId: string | null
  ancestorIds: string[]
  pathTitles: string[]
  isLeaf: boolean
  siblingIds: string[]
}

export interface BlueprintLightboxItem {
  imageUrl: string
  title: string
  caption?: string
  meta?: string
  sourceLabel?: string
  timestamp?: string
  externalUrl?: string
}

export interface SystemBlueprintViewProps {
  spec: BlueprintWorkbenchSpec
  defaultTab?: BlueprintTabId
  activeTab?: BlueprintTabId
  onTabChange?: (tab: BlueprintTabId) => void
  className?: string
}
