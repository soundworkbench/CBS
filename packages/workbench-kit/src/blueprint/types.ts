export type BlueprintGateStatus = 'verified' | 'needs_evidence' | 'beta' | 'wip' | 'plan'

export type BlueprintRawStatus = 'prod' | BlueprintGateStatus

export type BlueprintVisualMode =
  | 'table'
  | 'grid'
  | 'kanban'
  | 'split'
  | 'tree'
  | 'dashboard'
  | 'timeline'
  | 'canvas'
  | (string & {})

export type BlueprintBenchmarkTier = 'traditional' | 'cloud_native' | '传统龙头' | '云原生标杆'

export interface BlueprintEvidenceMeta {
  verifiedAt: string
  viewport: string
  personas: string
  result: string
}

export interface BlueprintBehaviorItem {
  text: string
  passed: boolean
}

export interface BlueprintVerificationStep {
  step: string
  detail: string
}

export interface BlueprintVerificationContract {
  verified: boolean
  evidenceMeta: BlueprintEvidenceMeta
  behaviors: BlueprintBehaviorItem[]
  entries: string[]
  steps: BlueprintVerificationStep[]
  gotchas: string[]
}

export interface BlueprintMediaItem {
  key: string
  systemId: string
  systemName: string
  caption: string
  src?: string
  dataUri?: string
}

export interface BlueprintBenchmarkSystem {
  id: string
  name: string
  short: string
  tier: BlueprintBenchmarkTier
  domain: string
  absorb: string
  trim: string
}

export interface BlueprintModuleBenchmark {
  /** 1 traditional industry leader benchmark ID or display label. */
  systems: string[]
  /** 2 modern cloud-native benchmark IDs or display labels. */
  cloudNative: string[]
  /** Optional combined list of benchmark system IDs for filtering. */
  allSystems?: string[]
  benchName?: string
  advice?: string
  pros?: string
  cons?: string
  /** Keys referencing `BlueprintWorkbenchSpec.media`. */
  media?: string[]
}

export interface BlueprintLeaf {
  code: string
  name: string
  desc: string
  status: BlueprintRawStatus
  wave?: string
  contract?: BlueprintVerificationContract
}

export interface BlueprintGroup {
  code: string
  name: string
  l4s: BlueprintLeaf[]
}

export interface BlueprintModule {
  code: string
  name: string
  note?: string
  visualMode: BlueprintVisualMode
  tabBudget: number
  benchmark?: BlueprintModuleBenchmark
  l3s: BlueprintGroup[]
}

export interface BlueprintDomain {
  code: string
  name: string
  note?: string
  modules: BlueprintModule[]
}

export interface BlueprintRelationNode {
  id: string
  name: string
  desc: string
  links: string[]
}

export interface BlueprintArchitectureLayer {
  name: string
  sub: string
  highlight?: boolean
  chips: string[]
}

export interface BlueprintDataBoundary {
  object: string
  source: string
  consumers: string
  mode: string
}

export interface BlueprintWorkbenchSpec {
  id: string
  name: string
  short?: string
  description?: string
  domains: BlueprintDomain[]
  benchmarks: BlueprintBenchmarkSystem[]
  media?: Record<string, BlueprintMediaItem>
  relations?: BlueprintRelationNode[]
  architectureLayers?: BlueprintArchitectureLayer[]
  dataBoundaries?: BlueprintDataBoundary[]
  trimmed?: string[]
}

export interface BlueprintModuleGateStats {
  total: number
  verified: number
  needsEvidence: number
  beta: number
  wip: number
  plan: number
  contracted: number
  counts: Record<BlueprintGateStatus, number>
}

export interface BlueprintStats {
  domainCount: number
  moduleCount: number
  groupCount: number
  leafCount: number
  counts: Record<BlueprintGateStatus, number>
  verifiedCount: number
  needsEvidenceCount: number
  contractedCount: number
  tabCompliantModules: number
  tabBudgetLimit: number
  benchmarkCoveredModules: number
  traditionalBenchmarkCount: number
  cloudNativeBenchmarkCount: number
  mediaCount: number
}
