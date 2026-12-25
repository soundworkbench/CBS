import { IPD_STANDARD_LANES } from './demo';
import type { IpdPhaseKey, IpdTemplate, IpdTemplateNode } from './types';

export type Step = [code: string, phaseKey: IpdPhaseKey, name: string, previous: string[], owner: string, outputs: string[], nodeKey?: string];

export function projectFlowTemplate(
  templateKey: string, name: string, stages: readonly { key: IpdPhaseKey; label: string }[], steps: Step[],
  nodePrefix = templateKey,
): IpdTemplate {
  const phases = stages.map(({ key, label }, index) => ({ key, label, order: index + 1 }));
  const nodes = new Map<string, IpdTemplateNode>();
  for (const [code, phaseKey, title, previous, ownerRole, deliverables, explicitKey] of steps) {
    const phase = phases.find(p => p.key === phaseKey);
    if (!phase || nodes.has(code)) throw new Error(`Invalid step ${templateKey}/${code}`);
    const nodeKey = explicitKey ?? nodePrefix + '_' + code.replace('.', '_');
    const gate = title.includes('评审');
    const predecessors = previous.map(id => {
      const parent = nodes.get(id);
      if (!parent) throw new Error(`Unknown predecessor ${templateKey}/${id}`);
      parent.successors.push(nodeKey);
      return parent.nodeKey;
    });
    nodes.set(code, {
      nodeKey, code, name: title, phaseKey, phaseLabel: phase.label, ownerRole,
      nodeType: gate ? 'gate' : 'activity', laneKey: gate ? 'gate' : ownerRole === '产品经理' ? 'biz' : 'eng',
      order: nodes.size + 1, mandatoryGrades: ['S', 'A', 'B'], predecessors, successors: [],
      wbsLinked: true, wbsLevel: 2, deliverables,
    });
  }
  return {
    templateKey, name, category: 'PDP', version: '1.0', isActive: true,
    phases, lanes: [...IPD_STANDARD_LANES], nodes: [...nodes.values()],
    deliverables: [], criteria: [], guardrails: [],
  };
}
