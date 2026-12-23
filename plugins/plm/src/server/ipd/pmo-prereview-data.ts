import type { IpdDevGuardrail, IpdPreReviewCriterionTemplate, IpdPreReviewStage,
  IpdTemplateDeliverableSpec, IpdAutoCheckRule } from '../../shared/ipd';

import { PMO_ACTIVE_PREREVIEW_GATES } from '../../shared/ipd/demo';
export { PMO_ACTIVE_PREREVIEW_GATES };

export const PMO_PREREVIEW_DELIVERABLES: IpdTemplateDeliverableSpec[] = PMO_ACTIVE_PREREVIEW_GATES.flatMap(
  stage => Array.from({ length: stage === 'DVT' ? 12 : ['立项','需求','总设计方案','详细设计方案'].includes(stage) ? 7 : 8 }, (_, i): IpdTemplateDeliverableSpec => {
    const base: IpdTemplateDeliverableSpec = {
      key: 'sample_' + stage + '_' + i, stage, sortOrder: i + 1, name: stage + '示例材料' + (i + 1),
      isRequired: i !== (stage === 'DVT' ? 11 : ['立项','需求','总设计方案','详细设计方案'].includes(stage) ? 6 : 7), suggestedArtifactKind: 'document',
    };
    if (stage === 'DVT' || stage === 'MP') {
      if (i === 0 && stage === 'DVT') return { ...base, name: 'BOM清单' };
      if (i === 0) return { ...base, name: 'BOM清单', suggestedArtifactKind: 'ebom_baseline', autoRule: 'ebom_frozen' };
      if (i === 1) return { ...base, name: '软件功能测试报告', suggestedArtifactKind: 'dvt_report', autoRule: 'dvt_critical_zero' };
      if (i === 2) return { ...base, name: '验证模型', suggestedArtifactKind: 'vault_file_3d', autoRule: 'markups_closed' };
      if (stage === 'MP' && i === 3) return { ...base, name: '产品资料', suggestedArtifactKind: 'release_package', autoRule: 'vault_released' };
    }
    return base;
  }),
);

const refs = ['需求:示例一', '总设计方案:示例二', '立项:示例三'];
const rules: IpdAutoCheckRule[] = ['ebom_frozen', 'markups_closed', 'dvt_critical_zero', 'vault_released'];
export const PMO_PREREVIEW_CRITERIA: IpdPreReviewCriterionTemplate[] = PMO_ACTIVE_PREREVIEW_GATES.flatMap(
  (stage, group) => Array.from({ length: 13 }, (_, i): IpdPreReviewCriterionTemplate => {
    const key = ['charter', 'requirements', 'plan', 'review', 'detail', 'evt', 'dvt', 'mp'][group];
    const autoRule = (stage === 'MP' && i >= 5 && i < 9) || (stage === 'DVT' && i >= 6 && i < 8)
      ? rules[i - 5] : undefined;
    return {
      itemKey: 'crit_' + key + '_' + String(i + 1).padStart(2, '0'), stage, sortOrder: i + 1,
      title: stage + '示例核验' + (i + 1), isVeto: i === 2 || i === 4,
      checkMode: autoRule ? 'auto_plm' : 'manual', autoRule,
      crossStageRef: group === 7 ? refs[i] : undefined,
      relatedDocs: [], criteriaPrompt: '请确认示例材料及版本',
    };
  }),
);
export const PMO_DEV_GUARDRAILS: IpdDevGuardrail[] = Array.from({ length: 16 }, (_, i) => ({
  key: 'sample_' + i, sortOrder: i + 1, isPinnedTop: i === 0, applicableStages: [PMO_ACTIVE_PREREVIEW_GATES[i % 8]],
  category: '示例', content: '核验输入输出一致性 ' + (i + 1),
}));
