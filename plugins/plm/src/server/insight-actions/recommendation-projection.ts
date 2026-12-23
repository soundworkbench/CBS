import {
  INSIGHT_ALLOWED_SECTIONS,
  INSIGHT_CONVERT_TARGET_TYPES,
  INSIGHT_PRODUCT_LINES,
  INSIGHT_REC_PRIORITIES,
  INSIGHT_REC_STATUSES,
  INSIGHT_REC_TYPES,
  type InsightComparisonSummary,
  type InsightEvidenceItem,
  type InsightRecommendationRecord,
  type InsightRecType,
} from '../../shared/insight-actions/index';
import { projectCanonicalRoleTitle, toPlainRow } from './errors';
import { RMA_ROOT_CAUSE_CATEGORIES } from '../../shared/doc-rma-pilot/types';
import { projectEvidenceLocator } from './evidence-locators';
import { safeBusinessId, safeDate } from './payload-guards';
import {
  formatMetricValue,
  readCertification,
  readMetricCode,
  readMetricValue,
  readModelCode,
  readScenario,
  readTechnology,
  SCENARIOS,
  TECHNOLOGIES,
  type CertificationCode,
  type MetricCode,
  type MetricValue,
  type ScenarioCode,
  type TechnologyCode,
} from './structured-signals';

const EVIDENCE_TITLES: Record<string, string> = {
  tenders: '公开招标线索',
  products: '公开竞品产品线索',
  news: '公开行业新闻线索',
  exhibitions: '公开展会动态',
  companies: '公开企业线索',
  industries: '公开行业线索',
  applications: '公开应用场景线索',
  taxonomy: '公开分类线索',
  rd_intel_signals: '本地核验情报',
  internal_rma: '内部 RMA 质量反馈',
};

export function projectEvidence(raw: unknown): InsightEvidenceItem[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Map<string, InsightEvidenceItem>();
  for (const value of raw) {
    const row = toPlainRow(value);
    const internal = row.section === 'internal_rma' || row.section === 'rd_rma_feedbacks';
    const section = internal ? 'internal_rma' : INSIGHT_ALLOWED_SECTIONS.find((s) => row.section === s) ??
      (row.section === 'rd_intel_signals' ? row.section : null);
    const locator = section && projectEvidenceLocator(section, row.entityId, row.url);
    if (!section || !locator) continue;
    unique.set(`${section}/${locator.entityId}`, {
      section, ...locator,
      title: locator.entityId.startsWith('ref:') ? '内部摘要引用' : EVIDENCE_TITLES[section]!,
      publishedAt: safeDate(row.publishedAt),
    });
    if (unique.size >= 8) break;
  }
  return [...unique.values()];
}

interface ComparedMetric {
  metric: MetricCode;
  competitor: MetricValue;
  reference: MetricValue;
}

export interface RecommendationContext {
  scenario?: ScenarioCode;
  technology?: TechnologyCode;
  certification?: CertificationCode;
  certificateExpiring?: boolean;
  trl?: number;
  rmaCategories?: Partial<Record<(typeof RMA_ROOT_CAUSE_CATEGORIES)[number] | 'unclassified', number>>;
  gapMetrics?: ComparedMetric[];
}

function projectContext(type: InsightRecType, value: unknown): RecommendationContext {
  const raw = toPlainRow(value);
  if (type === 'new_charter') {
    const scenario = readScenario(raw.scenario);
    return scenario ? { scenario } : {};
  }
  if (type === 'tech_preresearch') {
    const technology = readTechnology(raw.technology);
    const trl = positiveNumber(raw.trl);
    return { ...(technology && { technology }), ...(trl && trl < 4 && { trl }) };
  }
  if (type === 'tender_compliance') {
    const certification = readCertification(raw.certification);
    return { ...(certification && { certification }), ...(raw.certificateExpiring === true && { certificateExpiring: true }) };
  }
  const categories = toPlainRow(raw.rmaCategories);
  const rmaCategories = Object.fromEntries([...RMA_ROOT_CAUSE_CATEGORIES, 'unclassified'].flatMap((code) => {
    const count = positiveNumber(categories[code]);
    return count ? [[code, count]] : [];
  }));
  const gapMetrics = Array.isArray(raw.gapMetrics) ? raw.gapMetrics.slice(0, 20).flatMap((entry) => {
    const row = toPlainRow(entry);
    const metric = readMetricCode(row.metric);
    if (!metric) return [];
    const competitorValue = toPlainRow(row.competitor);
    const referenceValue = toPlainRow(row.reference);
    if (typeof competitorValue.value !== 'number' || typeof referenceValue.value !== 'number') return [];
    const competitor = readMetricValue(metric, competitorValue);
    const reference = readMetricValue(metric, referenceValue);
    return competitor && reference && competitor.unit === reference.unit ? [{ metric, competitor, reference }] : [];
  }) : [];
  return {
    ...(Object.keys(rmaCategories).length && { rmaCategories }),
    ...(gapMetrics.length && { gapMetrics }),
  };
}

function recommendationTemplates(
  type: InsightRecType, count: number, target: string | null, evidence: InsightEvidenceItem[], context: RecommendationContext,
): {
  title: string;
  rationale: string;
  recommended_action: string;
  comparison: InsightComparisonSummary | null;
} {
  if (type === 'new_charter') {
    const label = context.scenario ? SCENARIOS[context.scenario].label : '立项方向';
    return {
      title: `新产品立项评估：${label}`,
      rationale: `已收录 ${count} 条立项线索，需核验市场机会及本库成品与在研项目覆盖情况。`,
      recommended_action: '创建商业论证草稿，明确目标规格、定价与三年财务预测。',
      comparison: { summary: `当前方向：${label}` },
    };
  }
  if (type === 'tech_preresearch') {
    const label = context.technology ? TECHNOLOGIES[context.technology].label : '技术趋势';
    return {
      title: `核心技术预研：${label}`,
      rationale: `已收录 ${count} 条技术线索，${context.trl ? `当前成熟度为 TRL ${context.trl}` : '待核验本库技术成熟度'}。`,
      recommended_action: '创建 TRL 1 技术预研条目并安排原理验证与器件选型。',
      comparison: { summary: `预研方向：${label}` },
    };
  }
  if (type === 'tender_compliance') {
    const cert = context.certification ?? '适用认证';
    return {
      title: `招标认证缺口响应：${cert}`,
      rationale: `已收录 ${count} 条相关线索，${context.certificateExpiring ? '适用证书需复核有效期' : '需核验适用证书覆盖范围'}。`,
      recommended_action: '在关联研发项目下创建合规攻关任务并安排测试与认证。',
      comparison: { summary: `核验范围：${cert}` },
    };
  }
  if (evidence.some((item) => item.section === 'internal_rma')) {
    const breakdown = Object.entries(context.rmaCategories ?? {})
      .map(([code, cases]) => `${code === 'unclassified' ? '未分类' : code} ${cases} 起`).join('、');
    return {
      title: target ? `质量痛点改进：${target}` : '质量痛点改进',
      rationale: `已收录 ${count} 起内部 RMA 质量反馈${breakdown ? `（分类：${breakdown}）` : ''}，需工程核验。`,
      recommended_action: '创建研发改进需求并开展复现核验。',
      comparison: null,
    };
  }
  const gapMetrics = context.gapMetrics?.map((metric) => ({
    metric: metric.metric,
    competitor: formatMetricValue(metric.competitor),
    reference: formatMetricValue(metric.reference),
  }));
  return {
    title: '产品竞争力升级：竞品规格对标',
    rationale: gapMetrics?.length
      ? `本地参数库已匹配 ${gapMetrics.length} 项指标，待工程核验测试条件与差距。`
      : '已收录竞品规格线索，缺少可比本地指标基线，待工程核验适用型号及测试条件。',
    recommended_action: '创建 PLM 研发改进需求并核验适用型号、参数和测试条件。',
    comparison: {
      summary: '竞品公开规格待工程核验',
      ...(target && { referenceBaseline: `关联编码：${target}` }),
      ...(gapMetrics?.length && { gapMetrics }),
    },
  };
}

export function projectRecommendationContent(raw: Record<string, unknown>) {
  const recType = INSIGHT_REC_TYPES.find((value) => raw.rec_type === value) ?? 'new_charter';
  const evidence = projectEvidence(raw.evidence_json);
  const target = readModelCode(raw.target_model_or_sap);
  const count = positiveNumber(raw.signal_count) ?? 1;
  const context = projectContext(recType, raw.comparison_json);
  const { comparison, ...display } = recommendationTemplates(recType, count, target, evidence, context);
  return {
    content: {
      ...display,
      rec_type: recType,
      priority: INSIGHT_REC_PRIORITIES.find((value) => raw.priority === value) ?? 'P1',
      product_line: INSIGHT_PRODUCT_LINES.find((value) => raw.product_line === value) ?? 'SHARED',
      target_model_or_sap: target,
      confidence_score: Math.min(100, positiveNumber(raw.confidence_score) ?? 70),
      signal_count: count,
      evidence_json: evidence,
      comparison_json: context,
    },
    comparison,
  };
}

const SAFE_DECISION_REASONS = [
  '证据不足',
  '超出适用范围',
  '当前优先级较低',
  '已纳入现有项目',
  '本年度产线已排满',
  '已采纳并一键转化',
  '已忽略，待后续评估',
  '人工重新打开进入待决策队列',
] as const;

export function projectDecisionReason(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return SAFE_DECISION_REASONS.find((reason) => reason === value) ??
    (/^暂缓 (?:[1-9]|[1-9]\d|1[0-7]\d|180) 天复审$/.test(value) ? value : null);
}

export function effectiveRecommendationStatus(raw: Record<string, unknown>, now: Date) {
  const status = INSIGHT_REC_STATUSES.find((candidate) => raw.status === candidate) ?? 'open';
  const until = safeDate(raw.snooze_until);
  return status === 'snoozed' && until && Date.parse(until) <= now.getTime() ? 'open' : status;
}

function positiveNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export function mapRecommendationRow(
  raw: Record<string, unknown>,
  now = new Date(),
): InsightRecommendationRecord {
  const status = effectiveRecommendationStatus(raw, now);
  const { content, comparison } = projectRecommendationContent(raw);
  return {
    ...content,
    id: positiveNumber(raw.id) ?? 0,
    rec_code: safeBusinessId(raw.rec_code, 80) ?? '',
    dedup_key: typeof raw.dedup_key === 'string' ? /:[a-f0-9]{16}$/.exec(raw.dedup_key)?.[0].slice(1) ?? '' : '',
    comparison_json: comparison,
    status,
    snooze_until: status === 'snoozed' ? safeDate(raw.snooze_until) : null,
    decision_reason: projectDecisionReason(raw.decision_reason),
    converted_target_type: INSIGHT_CONVERT_TARGET_TYPES.find((value) => raw.converted_target_type === value) ?? null,
    converted_target_id: positiveNumber(raw.converted_target_id),
    converted_target_code: safeBusinessId(raw.converted_target_code),
    lock_version: positiveNumber(raw.lock_version) ?? 1,
    decided_by_user_id: null,
    decided_by_name: projectCanonicalRoleTitle(raw.decided_by_name),
    created_at: safeDate(raw.created_at ?? raw.createdAt) ?? '',
    updated_at: safeDate(raw.updated_at ?? raw.updatedAt) ?? '',
  };
}
