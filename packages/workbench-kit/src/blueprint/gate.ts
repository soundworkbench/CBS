import type {
  BlueprintArchitectureLayer,
  BlueprintBenchmarkTier,
  BlueprintGateStatus,
  BlueprintLeaf,
  BlueprintModule,
  BlueprintModuleGateStats,
  BlueprintStats,
  BlueprintWorkbenchSpec,
} from './types'

export const BLUEPRINT_TAB_BUDGET_LIMIT = 4

export const BLUEPRINT_GATE_LABELS: Record<BlueprintGateStatus, string> = {
  verified: '已闭环',
  needs_evidence: '待补实证',
  beta: '初级可用',
  wip: '开发中',
  plan: '规划中',
}

export const BLUEPRINT_VISUAL_LABELS: Record<string, string> = {
  table: '标准列表',
  grid: '卡片网格',
  kanban: '状态看板',
  split: '分栏工作台',
  tree: '结构树表',
  dashboard: '分析驾驶舱',
  timeline: '甘特时间线',
  canvas: '可视画布',
}

export const DEFAULT_BLUEPRINT_ARCHITECTURE_LAYERS: readonly BlueprintArchitectureLayer[] = [
  {
    name: '共享外壳层',
    sub: '统一入口与工作台治理',
    highlight: true,
    chips: ['工作台统一切换', '全局快捷搜索', '个人接入密钥', '工作台管理中心', '共享系统蓝图', '深浅双色主题'],
  },
  {
    name: '共享视觉原语层',
    sub: '统一交互与组件规范',
    chips: ['0px 导引线树表', '侧抽屉契约实证视图', '多模态列表与网格', '统一文档与模型预览', '语义状态胶囊', '协同评论与动态流'],
  },
  {
    name: '业务工作台能力层',
    sub: '各业务域插件独立演进',
    chips: ['主数据与结构协同', '质量闭环与变更校验', '年度计划与目标分解', '核心实体与血缘目录', '新业务域按契约接入'],
  },
  {
    name: '单一数据与安全底座',
    sub: '同源直连与不可篡改审计',
    chips: ['单一数据库同源直连', '统一单点登录与实时鉴权', '不可篡改审计链路', '受控文档只读与动态水印', '公开通用底座与私有配置隔离'],
  },
]

export function isTraditionalBenchmark(tier: BlueprintBenchmarkTier): boolean {
  return tier === 'traditional' || tier === '传统龙头'
}

export function isCloudNativeBenchmark(tier: BlueprintBenchmarkTier): boolean {
  return tier === 'cloud_native' || tier === '云原生标杆'
}

/**
 * Honest verification rule: no leaf may be marked `verified` without an attached
 * contract whose `verified` flag is explicitly `true`. Leaves claiming `prod`
 * (or `verified`) without verified evidence are automatically downgraded to
 * `needs_evidence`.
 */
export function evaluateLeafGateStatus(
  leaf: Pick<BlueprintLeaf, 'status' | 'contract'>,
): BlueprintGateStatus {
  if (leaf.contract?.verified === true) {
    return 'verified'
  }
  if (leaf.status === 'prod' || leaf.status === 'verified' || leaf.status === 'needs_evidence') {
    return 'needs_evidence'
  }
  if (leaf.status === 'beta' || leaf.status === 'wip' || leaf.status === 'plan') {
    return leaf.status
  }
  return 'plan'
}

export function hasThreeGenBenchmarkCoverage(mod: BlueprintModule): boolean {
  const bm = mod.benchmark
  if (!bm) return false
  const hasTraditional = Array.isArray(bm.systems) && bm.systems.length >= 1
  const hasCloudNative = Array.isArray(bm.cloudNative) && bm.cloudNative.length >= 1
  return hasTraditional && hasCloudNative
}

export function computeModuleGateStats(mod: BlueprintModule): BlueprintModuleGateStats {
  const counts: Record<BlueprintGateStatus, number> = {
    verified: 0,
    needs_evidence: 0,
    beta: 0,
    wip: 0,
    plan: 0,
  }
  let total = 0
  let contracted = 0

  for (const group of mod.l3s) {
    for (const leaf of group.l4s) {
      total += 1
      const status = evaluateLeafGateStatus(leaf)
      counts[status] += 1
      if (leaf.contract) {
        contracted += 1
      }
    }
  }

  return {
    total,
    verified: counts.verified,
    needsEvidence: counts.needs_evidence,
    beta: counts.beta,
    wip: counts.wip,
    plan: counts.plan,
    contracted,
    counts,
  }
}

export function computeBlueprintStats(spec: BlueprintWorkbenchSpec): BlueprintStats {
  const counts: Record<BlueprintGateStatus, number> = {
    verified: 0,
    needs_evidence: 0,
    beta: 0,
    wip: 0,
    plan: 0,
  }

  let moduleCount = 0
  let groupCount = 0
  let leafCount = 0
  let contractedCount = 0
  let tabCompliantModules = 0
  let benchmarkCoveredModules = 0

  for (const domain of spec.domains) {
    for (const mod of domain.modules) {
      moduleCount += 1
      groupCount += mod.l3s.length
      if ((mod.tabBudget ?? BLUEPRINT_TAB_BUDGET_LIMIT) <= BLUEPRINT_TAB_BUDGET_LIMIT) {
        tabCompliantModules += 1
      }
      if (hasThreeGenBenchmarkCoverage(mod)) {
        benchmarkCoveredModules += 1
      }

      const modStats = computeModuleGateStats(mod)
      leafCount += modStats.total
      contractedCount += modStats.contracted
      counts.verified += modStats.counts.verified
      counts.needs_evidence += modStats.counts.needs_evidence
      counts.beta += modStats.counts.beta
      counts.wip += modStats.counts.wip
      counts.plan += modStats.counts.plan
    }
  }

  let traditionalBenchmarkCount = 0
  let cloudNativeBenchmarkCount = 0
  for (const bench of spec.benchmarks) {
    if (isTraditionalBenchmark(bench.tier)) traditionalBenchmarkCount += 1
    else if (isCloudNativeBenchmark(bench.tier)) cloudNativeBenchmarkCount += 1
  }

  const mediaCount = spec.media ? Object.keys(spec.media).length : 0

  return {
    domainCount: spec.domains.length,
    moduleCount,
    groupCount,
    leafCount,
    counts,
    verifiedCount: counts.verified,
    needsEvidenceCount: counts.needs_evidence,
    contractedCount,
    tabCompliantModules,
    tabBudgetLimit: BLUEPRINT_TAB_BUDGET_LIMIT,
    benchmarkCoveredModules,
    traditionalBenchmarkCount,
    cloudNativeBenchmarkCount,
    mediaCount,
  }
}
