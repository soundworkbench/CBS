/**
 * Pure domain calculators, label dictionaries, and formatting helpers for GTM Hub.
 * Shared across server services and React client panels.
 */
import {
  GTM_APPEALS_DIMENSIONS,
  GTM_FUNNEL_STAGES,
  GTM_IPD_GATE_ANCHORS,
  GTM_LAUNCH_PLAN_STATUSES,
  GTM_LAUNCH_TIERS,
  GTM_ORDER_OUTCOMES,
  GTM_ORDER_SLOTS,
  GTM_READINESS_DOMAINS,
  GTM_READINESS_ITEM_STATUSES,
  GTM_SALES_KIT_APPROVAL_STATUSES,
  GTM_SALES_KIT_TYPES,
  GTM_TARGET_ROLES,
  GTM_VALUE_PROP_ITEM_TYPES,
  GTM_VALUE_PROP_STATUSES,
  GTM_WIN_LOSS_REASON_TAGS,
  type GtmAppealsDimension,
  type GtmAppealsScores,
  type GtmAudienceScope,
  type GtmFunnelStage,
  type GtmIpdGateAnchor,
  type GtmLaunchPlanStatus,
  type GtmLaunchTier,
  type GtmOnePagerGuidance,
  type GtmOrderOutcome,
  type GtmOrderSlot,
  type GtmReadinessCheckItem,
  type GtmReadinessDomain,
  type GtmReadinessItemStatus,
  type GtmSalesKitApprovalStatus,
  type GtmSalesKitType,
  type GtmTargetRole,
  type GtmValuePropItemType,
  type GtmValuePropStatus,
  type GtmWinLossReasonTag,
} from './types';

export const GTM_LAUNCH_TIER_LABELS: Record<GtmLaunchTier, string> = {
  tier1_flagship: 'Tier 1 旗舰发布',
  tier2_major: 'Tier 2 重点迭代',
  tier3_update: 'Tier 3 常规更新',
};

export const GTM_IPD_GATE_ANCHOR_LABELS: Record<GtmIpdGateAnchor, string> = {
  CDCP: 'CDCP 概念决策评审',
  PDCP: 'PDCP 计划决策评审',
  TR4A: 'TR4A 样机验证评审',
  TR5: 'TR5 试产就绪评审',
  LDCP_GA: 'LDCP / GA 上市发布评审',
};

export const GTM_READINESS_DOMAIN_LABELS: Record<GtmReadinessDomain, string> = {
  rd: '研发就绪',
  marketing: '市场营销',
  sales: '销售赋能',
  service: '技术服务',
  supply_chain: '供应链交付',
  compliance: '合规与防护认证',
};

export const GTM_READINESS_ITEM_STATUS_LABELS: Record<GtmReadinessItemStatus, string> = {
  not_started: '未启动',
  in_progress: '推进中',
  ready: '已就绪',
  blocked: '阻塞项',
};

export const GTM_LAUNCH_PLAN_STATUS_LABELS: Record<GtmLaunchPlanStatus, string> = {
  draft: '草稿规划',
  active: '执行推进中',
  ready_for_ga: 'GA 就绪待发',
  launched: '已正式上市',
  archived: '已归档',
};

export const GTM_VALUE_PROP_ITEM_TYPE_LABELS: Record<GtmValuePropItemType, string> = {
  appeals_profile: '$APPEALS 8 维雷达',
  ffab_card: 'FFAB 卖点卡片',
  battlecard: '竞品攻防卡',
};

export const GTM_VALUE_PROP_STATUS_LABELS: Record<GtmValuePropStatus, string> = {
  draft: '草稿编写',
  verified: '已核验生效',
  archived: '已归档',
};

export const GTM_APPEALS_DIMENSION_LABELS: Record<GtmAppealsDimension, string> = {
  price: '$ 价格竞争力 (Price)',
  availability: 'A 可获得性与交期 (Availability)',
  packaging: 'P 包装与外观工业设计 (Packaging)',
  performance: 'P 光学性能指标 (Performance)',
  ease_of_use: 'E 现场易用性 (Ease of Use)',
  assurances: 'A 质量防护与质保 (Assurances)',
  life_cycle_cost: 'L 全生命周期成本 (Life Cycle Cost)',
  social_acceptance: 'S 行业口碑与合规认可 (Social Acceptance)',
};

export const GTM_SALES_KIT_TYPE_LABELS: Record<GtmSalesKitType, string> = {
  one_pager: '销售一纸禅',
  presales_deck: '分角色售前胶片',
  config_quote: '标准配置与目录价指引',
  sales_playbook: '销售指导书',
  internal_faq: '内部 FAQ（严禁外发）',
  case_study: '行业成功案例库',
};

export const GTM_TARGET_ROLE_LABELS: Record<GtmTargetRole, string> = {
  sales: '一线销售',
  presales_fae: '售前 FAE',
  channel_partner: '渠道伙伴',
  key_account_mgr: '大客户经理',
  executive_visit: '高层拜访',
};

export const GTM_AUDIENCE_SCOPE_LABELS: Record<GtmAudienceScope, string> = {
  internal_only: '仅限内部',
  channel: '渠道伙伴可见',
  customer: '可外发客户',
};

export const GTM_SALES_KIT_APPROVAL_STATUS_LABELS: Record<GtmSalesKitApprovalStatus, string> = {
  draft: '草稿编制',
  in_review: '待评审发布',
  published: '已发布生效',
  superseded: '已被新版本取代',
};

export const GTM_FUNNEL_STAGE_LABELS: Record<GtmFunnelStage, string> = {
  target_customer: '目标客户圈选',
  validation_proto: '验证样机试用',
  first_three_lighthouse: '前三单样板点',
  scale_replication: '规模化复制',
};

export const GTM_ORDER_SLOT_LABELS: Record<GtmOrderSlot, string> = {
  '1': '第 1 单样板点',
  '2': '第 2 单样板点',
  '3': '第 3 单样板点',
  scale: '规模复制单',
};

export const GTM_ORDER_OUTCOME_LABELS: Record<GtmOrderOutcome, string> = {
  in_progress: '推进跟进中',
  won: '已中标达成',
  lost: '未中标/丢单',
};

export const GTM_WIN_LOSS_REASON_LABELS: Record<GtmWinLossReasonTag, string> = {
  price: '价格与预算',
  performance: '核心性能与灵敏度',
  lead_time: '交付周期',
  ex_proof_cert: '防护与安规认证',
  service: '售后与现场服务',
  competitor_relation: '竞品存量关系',
  ecosystem: '系统集成与生态',
  delivery_quality: '交付稳定性与质量',
};

export const SHELF_PROMOTION_THRESHOLD = 3;
export const SHELF_PROMOTION_NOTICE = '满三单建议收归公共货架';

export interface ReadinessDomainStat {
  domain: GtmReadinessDomain;
  total: number;
  ready: number;
  blocked: number;
  pct: number;
}

export interface LaunchReadinessSummary {
  readinessScore: number;
  blockingCount: number;
  domainStats: Record<GtmReadinessDomain, ReadinessDomainStat>;
}

/**
 * Computes overall GA launch readiness score (0-100) and unresolved blocking count across the 6 GTM domains.
 */
export function computeLaunchReadiness(
  items: readonly GtmReadinessCheckItem[],
): LaunchReadinessSummary {
  const domainStats = {} as Record<GtmReadinessDomain, ReadinessDomainStat>;
  for (const domain of GTM_READINESS_DOMAINS) {
    domainStats[domain] = { domain, total: 0, ready: 0, blocked: 0, pct: 0 };
  }

  let totalWeight = 0;
  let earnedWeight = 0;
  let blockingCount = 0;

  for (const item of items) {
    const stat = domainStats[item.domain];
    if (!stat) continue;
    stat.total += 1;
    totalWeight += 1;

    if (item.status === 'ready') {
      stat.ready += 1;
      earnedWeight += 1;
    } else if (item.status === 'in_progress') {
      earnedWeight += 0.5;
    }

    if (item.status === 'blocked' || (item.is_blocking && item.status !== 'ready')) {
      if (item.status === 'blocked') {
        stat.blocked += 1;
      }
      blockingCount += 1;
    }
  }

  for (const domain of GTM_READINESS_DOMAINS) {
    const stat = domainStats[domain];
    stat.pct = stat.total > 0 ? Math.round((stat.ready / stat.total) * 100) : 0;
  }

  const readinessScore =
    totalWeight > 0 ? Math.min(100, Math.max(0, Math.round((earnedWeight / totalWeight) * 100))) : 0;

  return { readinessScore, blockingCount, domainStats };
}

/**
 * Counts words for Chinese/English mixed sales enablement copy:
 * each CJK ideograph counts as 1 unit, and each contiguous alphanumeric token counts as 1 unit.
 */
export function countSalesKitWords(text: string): number {
  const normalized = (text ?? '').trim();
  if (!normalized) return 0;
  const cjkMatches = normalized.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? [];
  const stripped = normalized.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ');
  const latinMatches = stripped.match(/[A-Za-z0-9]+(?:[-_./][A-Za-z0-9]+)*/g) ?? [];
  return cjkMatches.length + latinMatches.length;
}

/**
 * Evaluates 300-500 word conciseness guidance for「销售一纸禅」(one_pager).
 */
export function evaluateOnePagerWordCount(wordCount: number): GtmOnePagerGuidance {
  if (wordCount < 300) {
    return {
      word_count: wordCount,
      target_min: 300,
      target_max: 500,
      status: 'too_short',
      message: `当前 ${wordCount} 字，低于销售一纸禅建议区间（300–500 字），建议补充核心痛点与量化价值`,
    };
  }
  if (wordCount > 500) {
    return {
      word_count: wordCount,
      target_min: 300,
      target_max: 500,
      status: 'too_long',
      message: `当前 ${wordCount} 字，超出销售一纸禅精炼上限（300–500 字），建议压缩冗余术语便于一线速记`,
    };
  }
  return {
    word_count: wordCount,
    target_min: 300,
    target_max: 500,
    status: 'optimal',
    message: `当前 ${wordCount} 字，符合销售一纸禅 300–500 字黄金精炼标准`,
  };
}

export function createDefaultAppealsScores(): GtmAppealsScores {
  return {
    price: { reference: 4, competitor: 3 },
    availability: { reference: 4, competitor: 3 },
    packaging: { reference: 4, competitor: 4 },
    performance: { reference: 5, competitor: 4 },
    ease_of_use: { reference: 4, competitor: 3 },
    assurances: { reference: 5, competitor: 4 },
    life_cycle_cost: { reference: 4, competitor: 3 },
    social_acceptance: { reference: 4, competitor: 4 },
  };
}

export function createDefaultReadinessChecklist(): GtmReadinessCheckItem[] {
  return [
    {
      id: 'rd-1',
      domain: 'rd',
      title: 'TR5 样机实测与固件基线冻结核验',
      owner_role: '硬件工程师',
      status: 'in_progress',
      is_blocking: true,
    },
    {
      id: 'mkt-1',
      domain: 'marketing',
      title: '$APPEALS 定位与 FFAB 核心卖点评审通过',
      owner_role: '产品经理',
      status: 'not_started',
      is_blocking: true,
    },
    {
      id: 'sales-1',
      domain: 'sales',
      title: '六五六销售工具包发布与一线赋能完成',
      owner_role: '销售赋能负责人',
      status: 'not_started',
      is_blocking: false,
    },
    {
      id: 'svc-1',
      domain: 'service',
      title: '现场维护手册、备件包与 FAE 排查指引就绪',
      owner_role: '售前FAE',
      status: 'not_started',
      is_blocking: false,
    },
    {
      id: 'sc-1',
      domain: 'supply_chain',
      title: '核心长交期器件备料与首批试产排产确认',
      owner_role: '供应链计划员',
      status: 'not_started',
      is_blocking: true,
    },
    {
      id: 'comp-1',
      domain: 'compliance',
      title: '防护认证（Ex）/ CE / 计量校准证书归档核验',
      owner_role: '合规认证工程师',
      status: 'not_started',
      is_blocking: true,
    },
  ];
}

export {
  GTM_APPEALS_DIMENSIONS,
  GTM_FUNNEL_STAGES,
  GTM_IPD_GATE_ANCHORS,
  GTM_LAUNCH_PLAN_STATUSES,
  GTM_LAUNCH_TIERS,
  GTM_ORDER_OUTCOMES,
  GTM_ORDER_SLOTS,
  GTM_READINESS_DOMAINS,
  GTM_READINESS_ITEM_STATUSES,
  GTM_SALES_KIT_APPROVAL_STATUSES,
  GTM_SALES_KIT_TYPES,
  GTM_TARGET_ROLES,
  GTM_VALUE_PROP_ITEM_TYPES,
  GTM_VALUE_PROP_STATUSES,
  GTM_WIN_LOSS_REASON_TAGS,
};
