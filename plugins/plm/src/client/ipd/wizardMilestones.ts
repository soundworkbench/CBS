import { catalogKey, STANDARD_IPD_TEMPLATE_KEY } from '../../shared/ipd/templateCatalog';
import { PROJECT_MILESTONES, PUBLIC_RD_TASK_DEADLINE } from '../../shared/ipd/projectMilestones';
import { PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY } from '../../shared/projectStages';
import {
  isNodeLockedForGrade,
  type IpdProjectGrade,
  type IpdTemplate,
} from './ipdClientTypes.js';

export interface WizardMilestoneItem {
  nodeKey: string;
  phaseKey: string;
  label: string;
}

const STANDARD_MILESTONES = Object.entries(PROJECT_MILESTONES);

export function resolveWizardMilestones(
  template: IpdTemplate,
  enabledNodeKeys: readonly string[],
  grade: IpdProjectGrade,
): WizardMilestoneItem[] {
  if (template.templateKey === PUBLIC_RD_TASK_FLOW_TEMPLATE_KEY) return [PUBLIC_RD_TASK_DEADLINE];
  const activeNodes = template.nodes
    .filter((node) => !node.isSummary && (isNodeLockedForGrade(node, grade) || enabledNodeKeys.includes(node.nodeKey)))
    .sort((a, b) => a.order - b.order);
  const activeByKey = new Map(activeNodes.map((n) => [n.nodeKey, n]));

  const matchedStandard = STANDARD_MILESTONES.filter(([key]) => activeByKey.has(key));
  if (matchedStandard.length > 0) {
    return matchedStandard.map(([nodeKey, label]) => ({
      nodeKey,
      phaseKey: activeByKey.get(nodeKey)!.phaseKey,
      label,
    }));
  }

  if (catalogKey(template.templateKey) === STANDARD_IPD_TEMPLATE_KEY) {
    return STANDARD_MILESTONES.map(([nodeKey, label]) => ({
      nodeKey,
      phaseKey: nodeKey === 'node_6_15' ? 'release' : '',
      label,
    }));
  }

  const orderedPhases = template.phases.slice().sort((a, b) => a.order - b.order);
  const items: WizardMilestoneItem[] = [];
  for (const phase of orderedPhases) {
    const phaseNodes = activeNodes.filter((n) => n.phaseKey === phase.key);
    if (phaseNodes.length === 0) continue;
    const gateNodes = phaseNodes.filter((n) => n.nodeType === 'gate');
    const target = gateNodes.at(-1) ?? phaseNodes.at(-1)!;
    const label = target.name.includes(phase.label)
      ? target.name
      : `${target.name}（${phase.label}）`;
    items.push({ nodeKey: target.nodeKey, phaseKey: phase.key, label });
  }
  return items;
}

export function resolvePlannedReleaseDate(
  template: IpdTemplate,
  milestones: readonly WizardMilestoneItem[],
  dates: Readonly<Record<string, string>>,
): string | null {
  if (dates.node_6_15) return dates.node_6_15;
  const lastPhaseKey = template.phases.slice().sort((a, b) => a.order - b.order).at(-1)?.key;
  if (!lastPhaseKey) return null;
  for (let i = milestones.length - 1; i >= 0; i--) {
    const m = milestones[i];
    if (m.phaseKey === lastPhaseKey && dates[m.nodeKey]) return dates[m.nodeKey];
  }
  return null;
}
