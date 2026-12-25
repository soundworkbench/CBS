import type { IpdNodeStatus, IpdPhaseKey, IpdTemplate, IpdTemplateNode } from '../../shared/ipd/types';
import {
  CBB_FLOW_TEMPLATE_KEY, CUSTOMER_FLOW_TEMPLATE_KEY, CUSTOMER_FLOW_STAGES, SOFTWARE_FLOW_TEMPLATE_KEY,
  PRE_RESEARCH_FLOW_TEMPLATE_KEY, PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY, PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY, TREND_DEV_FLOW_TEMPLATE_KEY,
} from '../../shared/projectStages';

const PHASE_ORDER: Partial<Record<IpdPhaseKey, number>> = {
  charter: 1,
  concept: 2,
  plan: 3,
  develop: 4,
  verify: 5,
  pilot: 6, // PVT maps to the first half of release in the six-stage flow.
  release: 6,
};

export interface LegacyStageMappingOutcome {
  legacyStage: string;
  isClosed: boolean;
  targetPhaseKey: IpdPhaseKey;
  targetStageLabel: string;
  mappingRule:
    | 'pre_research_flow'
    | 'public_rd_task_flow'
    | 'customer_flow'
    | 'software_flow'
    | 'cbb_flow'
    | 'charter_to_stage1'
    | 'concept_to_stage2'
    | 'plan_to_stage3'
    | 'develop_to_stage4'
    | 'verify_to_stage5'
    | 'pvt_to_stage6_front_half'
    | 'mp_open_to_stage6_back_half'
    | 'mp_closed_all_done';
  activeNodeRange: string;
}

export function customerStageMapping(legacy: LegacyStageMappingOutcome): LegacyStageMappingOutcome {
  const text = legacy.legacyStage;
  const isClosed = legacy.isClosed || text === '已结项';
  const exact = CUSTOMER_FLOW_STAGES.find(s => s.label === text || s.key === text);
  const target = isClosed ? 'closed' : exact?.key ?? (
    legacy.targetPhaseKey === 'release' ? 'shipment' :
    legacy.targetPhaseKey === 'verify' ? 'custom_verify' :
    legacy.targetPhaseKey === 'develop' || legacy.targetPhaseKey === 'plan' ? 'custom_develop' :
    'presales'
  );
  const index = CUSTOMER_FLOW_STAGES.findIndex(stage => stage.key === target);
  return {
    legacyStage: text, isClosed, targetPhaseKey: target,
    targetStageLabel: CUSTOMER_FLOW_STAGES[index].label,
    mappingRule: 'customer_flow', activeNodeRange: isClosed ? 'all_done' : (index + 1) + '.1',
  };
}

export function mapToTemplate(legacy: LegacyStageMappingOutcome, template: IpdTemplate): LegacyStageMappingOutcome {
  if (template.templateKey === CUSTOMER_FLOW_TEMPLATE_KEY) return customerStageMapping(legacy);
  if (template.templateKey === TREND_DEV_FLOW_TEMPLATE_KEY || template.templateKey === PRODUCT_IMPROVEMENT_FLOW_TEMPLATE_KEY) {
    const first = template.phases[0];
    if (!first || template.phases.some(p => p.key === legacy.targetPhaseKey)) return legacy;
    return { ...resolveLegacyStageMapping(first.label), legacyStage: legacy.legacyStage };
  }
  const research = template.templateKey === PRE_RESEARCH_FLOW_TEMPLATE_KEY;
  const publicTask = template.templateKey === PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY;
  const cbb = template.templateKey === CBB_FLOW_TEMPLATE_KEY;
  if (!research && !publicTask && !cbb && template.templateKey !== SOFTWARE_FLOW_TEMPLATE_KEY) return legacy;

  const text = legacy.legacyStage;
  const isClosed = legacy.isClosed || text === '已结项';
  const exact = template.phases.find(p => p.label === text || p.key === text);
  const design = cbb ? 'detail_design' : 'design';
  const fallback = legacy.targetPhaseKey === 'release' ? 'release'
    : legacy.targetPhaseKey === 'verify' || text === '交付' ? (cbb ? 'delivery' : 'verify')
    : legacy.targetPhaseKey === 'plan' || /设计|详设/.test(text) ? design
    : legacy.targetPhaseKey === 'develop' || /^成果[1-4]$/.test(text) ? (cbb ? 'result1' : 'develop')
    : 'charter';
  const researchPhase = /原型/.test(text) ? 'pr_prototype'
    : /方案/.test(text) || legacy.targetPhaseKey === 'plan' ? 'pr_scheme'
    : ['develop', 'verify', 'release'].includes(legacy.targetPhaseKey) ? 'pr_prototype' : 'pr_charter';
  const publicPhase = legacy.targetPhaseKey === 'release' ? 'pub_close'
    : ['develop', 'verify'].includes(legacy.targetPhaseKey) ? 'pub_execute' : 'pub_start';
  const key = isClosed ? (publicTask ? 'pub_close' : research ? 'pr_prototype' : 'release')
    : exact?.key ?? (publicTask ? publicPhase : research ? researchPhase : fallback);
  const phase = template.phases.find(p => p.key === key);
  const first = template.nodes.find(n => n.phaseKey === key && !n.isSummary);
  if (!phase || !first) throw new Error('目标模板缺少阶段或节点');
  return {
    legacyStage: text, isClosed, targetPhaseKey: key, targetStageLabel: phase.label,
    mappingRule: publicTask ? 'public_rd_task_flow' : research ? 'pre_research_flow' : cbb ? 'cbb_flow' : 'software_flow',
    activeNodeRange: isClosed ? 'all_done' : first.code,
  };
}

export function resolveLegacyStageMapping(
  rawStage: unknown,
  rawStatus?: unknown,
  rawCategory?: unknown,
): LegacyStageMappingOutcome {
  const text = String(rawStage ?? '').trim();
  const isClosed =
    rawStatus === 'done' ||
    rawStatus === 'archived' ||
    String(rawCategory ?? '').trim() === '已结项';

  if (isClosed) {
    return {
      legacyStage: text || '发布MP',
      isClosed: true,
      targetPhaseKey: 'release',
      targetStageLabel: '发布',
      mappingRule: 'mp_closed_all_done',
      activeNodeRange: 'all_done',
    };
  }
  if (/\b(?:pvt|pilot)\b|试产|小批/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'release',
      targetStageLabel: '发布',
      mappingRule: 'pvt_to_stage6_front_half',
      activeNodeRange: '6.1-6.9',
    };
  }
  if (/\b(?:mp|ga)\b|发布|上市|量产|结项/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'release',
      targetStageLabel: '发布',
      mappingRule: 'mp_open_to_stage6_back_half',
      activeNodeRange: '6.10-6.15',
    };
  }
  if (/\bdvt\b|验证|测试/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'verify',
      targetStageLabel: '验证',
      mappingRule: 'verify_to_stage5',
      activeNodeRange: '5.x',
    };
  }
  if (/\bevt\b|开发|研制|设计/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'develop',
      targetStageLabel: '开发',
      mappingRule: 'develop_to_stage4',
      activeNodeRange: '4.x',
    };
  }
  if (/计划|规划/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'plan',
      targetStageLabel: '计划',
      mappingRule: 'plan_to_stage3',
      activeNodeRange: '3.x',
    };
  }
  if (/概念|需求/i.test(text)) {
    return {
      legacyStage: text,
      isClosed: false,
      targetPhaseKey: 'concept',
      targetStageLabel: '概念',
      mappingRule: 'concept_to_stage2',
      activeNodeRange: '2.x',
    };
  }
  return {
    legacyStage: text || '立项',
    isClosed: false,
    targetPhaseKey: 'charter',
    targetStageLabel: '立项',
    mappingRule: 'charter_to_stage1',
    activeNodeRange: '1.x',
  };
}

function getStage6MinorIndex(code: string): number {
  const parts = code.split('.');
  if (parts[0] !== '6' || parts.length < 2) return 0;
  const minor = Number(parts[1]);
  return Number.isFinite(minor) ? minor : 0;
}

export function deriveRematchedNodeStatus(
  node: IpdTemplateNode,
  mapping: LegacyStageMappingOutcome,
  firstActiveTracker: { activated: boolean },
): IpdNodeStatus {
  if (mapping.mappingRule === 'mp_closed_all_done') {
    return 'done';
  }

  if (mapping.mappingRule === 'pre_research_flow' || mapping.mappingRule === 'public_rd_task_flow'
    || mapping.mappingRule === 'software_flow' || mapping.mappingRule === 'cbb_flow') {
    if (mapping.isClosed) return 'done';
    if (firstActiveTracker.activated) return 'not_started';
    if (node.phaseKey !== mapping.targetPhaseKey) return 'done';
    if (node.isSummary) return 'not_started';
    firstActiveTracker.activated = true;
    return 'in_progress';
  }

  if (mapping.mappingRule === 'customer_flow') {
    if (mapping.isClosed) return 'done';
    // Commercial work is independent. Shipping never implies commercial completion.
    if (node.code === mapping.activeNodeRange) return 'in_progress';
    if (node.wbsLinked === false || mapping.targetPhaseKey === 'commercial') return 'not_started';
    return Number(node.code.split('.')[0]) < Number(mapping.activeNodeRange.split('.')[0])
      ? 'done' : 'not_started';
  }

  const nodePhaseOrd = PHASE_ORDER[node.phaseKey] ?? 1;
  const targetPhaseOrd = PHASE_ORDER[mapping.targetPhaseKey] ?? 1;

  if (nodePhaseOrd < targetPhaseOrd) {
    return 'done';
  }
  if (nodePhaseOrd > targetPhaseOrd) {
    return 'not_started';
  }

  // Same phase as targetPhaseKey
  if (mapping.mappingRule === 'pvt_to_stage6_front_half') {
    const minor = getStage6MinorIndex(node.code);
    if (minor >= 1 && minor <= 9) {
      if (!node.isSummary && !firstActiveTracker.activated) {
        firstActiveTracker.activated = true;
        return 'in_progress';
      }
      return 'not_started';
    }
    return 'not_started';
  }

  if (mapping.mappingRule === 'mp_open_to_stage6_back_half') {
    const minor = getStage6MinorIndex(node.code);
    if (minor >= 1 && minor <= 9) {
      return 'done';
    }
    if (minor >= 10 && minor <= 15) {
      if (!node.isSummary && !firstActiveTracker.activated) {
        firstActiveTracker.activated = true;
        return 'in_progress';
      }
      return 'not_started';
    }
    return 'not_started';
  }

  // Standard stages 1..5
  if (!node.isSummary && !firstActiveTracker.activated) {
    firstActiveTracker.activated = true;
    return 'in_progress';
  }
  return 'not_started';
}
