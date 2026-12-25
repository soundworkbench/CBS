import type { IpdTemplate, IpdTemplateNode } from './types';
import { CUSTOMER_FLOW_STAGES, CUSTOMER_FLOW_TEMPLATE_KEY } from '../projectStages';
import { IPD_STANDARD_LANES } from './demo';

export { CUSTOMER_FLOW_TEMPLATE_KEY };
export const CUSTOMER_FLOW_TEMPLATE_NAME = '应用开发流程';
export const LEGACY_CUSTOMER_FLOW_NAME = '客户定制流程';

export function currentTemplateName(name: string) {
  return name === LEGACY_CUSTOMER_FLOW_NAME ? CUSTOMER_FLOW_TEMPLATE_NAME : name;
}

const phases = CUSTOMER_FLOW_STAGES.map(({ key, label }, index) => ({ key, label, order: index + 1 }));
const steps = [
  ['1.1', '需求确认', 'biz', '产品经理', null],
  ['2.1', '方案设计', 'eng', '项目经理', '1.1'],
  ['2.2', '样机备货', 'mfg', '项目经理', '2.1'],
  ['3.1', '样机验收', 'eng', '项目经理', '2.2'],
  ['4.1', '商务沟通', 'biz', '', null],
  ['5.1', '批量备货', 'mfg', '项目经理', '3.1'],
  ['6.1', '批量验收', 'eng', '项目经理', '5.1'],
  ['7.1', '结项', 'eng', '项目经理', '6.1'],
] as const;

function key(code: string) {
  return 'customer_' + code.replace('.', '_');
}

export const CUSTOMER_FLOW_TEMPLATE: IpdTemplate = {
  templateKey: CUSTOMER_FLOW_TEMPLATE_KEY,
  name: CUSTOMER_FLOW_TEMPLATE_NAME,
  category: 'PDP',
  version: '1.0',
  isActive: true,
  phases,
  lanes: [...IPD_STANDARD_LANES],
  nodes: steps.map(([code, name, laneKey, ownerRole, previous], index): IpdTemplateNode => {
    const phase = phases[Number(code[0]) - 1];
    const wbsLinked = code !== '4.1';
    return {
      nodeKey: key(code), code, name, laneKey, ownerRole,
      phaseKey: phase.key, phaseLabel: phase.label, nodeType: 'activity',
      order: index + 1, mandatoryGrades: ['S', 'A', 'B'],
      predecessors: previous ? [key(previous)] : [],
      successors: steps.filter(step => step[4] === code).map(step => key(step[0])),
      wbsLinked, ...(wbsLinked && { wbsLevel: 2 }),
    };
  }),
  deliverables: [],
  criteria: [],
  guardrails: [],
};
