import type { IpdTemplatePhase, IpdTemplateLane, IpdTemplateNode, IpdPreReviewStage } from './types';

// Generated example with uniform cardinalities. No imported workflow or checklist.
export const PMO_ACTIVE_PREREVIEW_GATES: readonly IpdPreReviewStage[] = [
  '立项', '需求', '总设计方案', '研发评审', '详细设计方案', 'EVT', 'DVT', 'MP',
];

export const DEFAULT_IPD_TEMPLATE_KEY = 'pdp_demo_v1';

export const IPD_STANDARD_PHASES: readonly IpdTemplatePhase[] = [
  { key: 'charter', label: '立项', order: 1 },
  { key: 'concept', label: '概念', order: 2 },
  { key: 'plan', label: '计划', order: 3 },
  { key: 'develop', label: '开发', order: 4 },
  { key: 'verify', label: '验证', order: 5 },
  { key: 'release', label: '发布', order: 6 },
];

export const IPD_STANDARD_LANES: readonly IpdTemplateLane[] = [
  { key: 'gate', label: '评审关口', order: 1 },
  { key: 'biz', label: '市场与业务', order: 2 },
  { key: 'eng', label: '研发与工程', order: 3 },
  { key: 'mfg', label: '制造与供应链', order: 4 },
];

// Each example phase has two work items and a review. The final pair runs concurrently.
export const IPD_STANDARD_PDP_NODES: readonly IpdTemplateNode[] = PMO_ACTIVE_PREREVIEW_GATES.flatMap(
  (stage, group) => {
    const phase = IPD_STANDARD_PHASES[Math.min(5, Math.floor(group * 6 / 8))];
    const review = (n: number) => n === 0 ? 'gate_charter' : n === 6 ? 'gate_tr5' : n === 7 ? 'gate_tr6' : 'review_' + n;
    const work = (n: number) => n === 7 ? ['release_early_sales', 'release_mfg_pack'] :
      [n === 0 ? 'charter_biz_brief' : n === 5 ? 'dev_evt_proto' : n === 6 ? 'verify_dvt_test' : 'prepare_' + n,
        'verify_' + n];
    const common = { phaseKey: phase.key, phaseLabel: phase.label };
    const tasks = work(group).map((nodeKey, i): IpdTemplateNode => ({
      ...common, nodeKey, code: 'TASK-' + group + '-' + i, name: stage + (i ? '示例验证' : '示例准备'),
      nodeType: 'activity', laneKey: i ? 'mfg' : 'eng', ownerRole: group === 0 ? '产品经理' : '硬件工程师',
      order: 3 * group + i + 1, mandatoryGrades: group === 7 ? ['S','A','B'] : ['S','A'], predecessors: group ? [review(group - 1)] : [],
      successors: [review(group)],
    }));
    const gate: IpdTemplateNode = {
      ...common, nodeKey: review(group), code: 'R-' + group, name: stage + '示例评审',
      nodeType: 'gate', laneKey: 'gate', ownerRole: stage === 'DVT' ? 'TR评审专家' : 'PMO',
      order: 3 * group + 3, mandatoryGrades: ['S','A','B'], predecessors: work(group),
      successors: group < 7 ? work(group + 1) : [], preReviewStage: stage,
      autoRules: stage === 'DVT' ? ['ebom_frozen','markups_closed','dvt_critical_zero'] :
        stage === 'MP' ? ['ebom_frozen','dvt_critical_zero','vault_released'] : [],
    };
    return [...tasks, gate];
  },
);
