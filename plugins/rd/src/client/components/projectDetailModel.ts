import type { RdProject, WorkflowNode } from '../../shared/types';
import type {
  IpdProjectDetailResponse,
  IpdPreReviewCriterion,
  IpdTrGateVerdict,
  IpdWorkflowNodeDetail,
} from '../ipd/index';

export type ProjectDetailStageKey = 'concept' | 'plan' | 'develop' | 'verify' | 'pilot' | 'release';
export type ProjectDetailTabKey = 'review' | 'wbs' | 'issues' | 'bom' | 'timesheet';

export interface ProjectDetailStageMeta {
  key: ProjectDetailStageKey;
  label: string;
  shortLabel: string;
}

export const PROJECT_DETAIL_STAGES: readonly ProjectDetailStageMeta[] = [
  { key: 'concept', label: '概念', shortLabel: '概念' },
  { key: 'plan', label: '计划', shortLabel: '计划' },
  { key: 'develop', label: '开发 TR4', shortLabel: 'TR4' },
  { key: 'verify', label: '验证', shortLabel: '验证' },
  { key: 'pilot', label: '试产', shortLabel: '试产' },
  { key: 'release', label: '发布', shortLabel: '发布' },
] as const;

export const PROJECT_DETAIL_TABS: ReadonlyArray<{ key: ProjectDetailTabKey; label: string }> = [
  { key: 'review', label: '流程评审' },
  { key: 'wbs', label: 'WBS任务' },
  { key: 'issues', label: '问题缺陷' },
  { key: 'bom', label: 'BOM图档' },
  { key: 'timesheet', label: '工时人力' },
] as const;

export function mapTextToDetailStageKey(text: string): ProjectDetailStageKey {
  if (/发布|上市|量产|结项|生命周期|\bGA\b|\bMP\b/i.test(text)) return 'release';
  if (/试产|小批|\bPVT\b/i.test(text)) return 'pilot';
  if (/验证|测试|\bDVT\b|\bTR5\b/i.test(text)) return 'verify';
  if (/开发|设计|研制|\bEVT\b|\bTR4\b/i.test(text)) return 'develop';
  if (/计划|规划|\bTR2\b|\bTR3\b|PDCP/i.test(text)) return 'plan';
  return 'concept';
}

export function mapNodeToDetailStageKey(node: Pick<WorkflowNode, 'st' | 't' | 'n'>): ProjectDetailStageKey {
  // A phase is authoritative. Activity names often contain another phase's vocabulary.
  const phase = node.st.trim().toLowerCase();
  if (['charter', 'concept', '立项', '概念'].includes(phase)) return 'concept';
  if (['plan', '计划'].includes(phase)) return 'plan';
  if (['develop', '开发'].includes(phase)) return 'develop';
  if (['verify', '验证'].includes(phase)) return /试产|小批|PVT/i.test(`${node.t} ${node.n}`) ? 'pilot' : 'verify';
  if (['pilot', '试产'].includes(phase)) return 'pilot';
  if (['release', '发布'].includes(phase)) return 'release';
  return mapTextToDetailStageKey(`${node.st} ${node.t} ${node.n}`);
}

export function resolveCurrentStageIndex(project: RdProject, nodes: WorkflowNode[]): number {
  if (project.fin) return PROJECT_DETAIL_STAGES.length - 1;
  const doingNode = nodes.find((n) => n.s === 'doing');
  const key = doingNode ? mapNodeToDetailStageKey(doingNode) : mapTextToDetailStageKey(project.st);
  const idx = PROJECT_DETAIL_STAGES.findIndex((s) => s.key === key);
  return idx >= 0 ? idx : 0;
}

export type StepState = 'done' | 'active' | 'pending';

export interface StageStepGroup {
  id: string;
  order: number;
  title: string;
  state: StepState;
  nodes: WorkflowNode[];
  doneCount: number;
  totalCount: number;
}

export function buildStageSteps(
  stageKey: ProjectDetailStageKey,
  allNodes: WorkflowNode[],
): StageStepGroup[] {
  const stageNodes = allNodes.filter((n) => mapNodeToDetailStageKey(n) === stageKey);
  if (stageNodes.length === 0) return [];

  const buckets = new Map<string, { title: string; nodes: WorkflowNode[] }>();
  for (const node of stageNodes) {
    const isGate = node.g === 1 || node.bd === 'gate';
    const key = node.pk?.trim()
      ? `pk:${node.pk.trim()}`
      : isGate
        ? 'group:gate'
        : `band:${node.bd || 'eng'}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.nodes.push(node);
    } else {
      const title = isGate
        ? '阶段评审与准出'
        : node.bd === 'biz'
          ? '需求与方案确认'
          : node.bd === 'mfg'
            ? '工艺与试产准备'
            : '研发设计与实现';
      buckets.set(key, { title, nodes: [node] });
    }
  }

  const ordered = Array.from(buckets.entries()).sort(([aKey], [bKey]) => {
    if (aKey === 'group:gate' && bKey !== 'group:gate') return 1;
    if (bKey === 'group:gate' && aKey !== 'group:gate') return -1;
    return 0;
  });

  let activeAssigned = false;
  return ordered.map(([id, bucket], idx) => {
    const doneCount = bucket.nodes.filter((n) => n.s === 'finished').length;
    const totalCount = bucket.nodes.length;
    const allDone = doneCount === totalCount && totalCount > 0;
    const hasDoing = bucket.nodes.some((n) => n.s === 'doing');
    let state: StepState = 'pending';
    if (allDone) {
      state = 'done';
    } else if (hasDoing || !activeAssigned) {
      state = 'active';
      activeAssigned = true;
    }
    return {
      id: `${stageKey}-${id}-${idx + 1}`,
      order: idx + 1,
      title: `步骤 ${idx + 1} · ${bucket.title}`,
      state,
      nodes: bucket.nodes,
      doneCount,
      totalCount,
    };
  });
}

export interface StageChecklistItem {
  id: string;
  itemKey: string;
  nodeKey: string;
  title: string;
  isVeto: boolean;
  checked: boolean;
  note: string;
  backedByCriterion: boolean;
}

export interface StageChecklistSummary {
  stage: ProjectDetailStageMeta;
  gates: { key: string; name: string }[];
  gateNodeKey: string;
  gateNodeLockVersion: number;
  gateOwnerRole: string;
  vetoItems: StageChecklistItem[];
  regularItems: StageChecklistItem[];
  totalCount: number;
  passedCount: number;
  vetoBlockedCount: number;
  allPassed: boolean;
  canLaunchFeishu: boolean;
}

export function mapDetailNodeStage(node: IpdWorkflowNodeDetail): ProjectDetailStageKey {
  return mapNodeToDetailStageKey({ st: node.stageKey || node.stageLabel, t: `${node.stageLabel} ${node.code}`, n: node.name });
}

export function buildStageChecklist(
  stage: ProjectDetailStageMeta,
  allNodes: WorkflowNode[],
  ipdDetail: IpdProjectDetailResponse | null,
  trVerdict: IpdTrGateVerdict | null,
  selectedGateKey?: string,
): StageChecklistSummary {
  const stageWfNodes = allNodes.filter((n) => mapNodeToDetailStageKey(n) === stage.key);
  const stageDetailNodes = (ipdDetail?.nodes ?? []).filter((n) => mapDetailNodeStage(n) === stage.key);
  const gates = ipdDetail
    ? stageDetailNodes.filter(n => n.nodeType === 'gate' && !n.isTailoredOut)
      .map(n => ({ key: n.nodeKey, name: n.name }))
    : stageWfNodes.filter(n => n.g === 1 || n.bd === 'gate').map(n => ({ key: n.k, name: n.n }));
  const gateNodeKey = (gates.find(g => g.key === selectedGateKey) ?? gates[0])?.key ?? '';
  const gateDetailNode = stageDetailNodes.find(n => n.nodeKey === gateNodeKey);
  const gateWfNode = stageWfNodes.find(n => n.k === gateNodeKey);
  const verdict = trVerdict?.nodeKey === gateNodeKey && trVerdict.projectId === ipdDetail?.project.workItemId
    ? trVerdict : null;
  const gateNodeLockVersion = gateDetailNode?.lockVersion ?? 1;
  const gateOwnerRole = gateDetailNode?.ownerRole ?? gateWfNode?.rl ?? 'PDT经理';

  const items: StageChecklistItem[] = [];
  const seenKeys = new Set<string>();

  const criteriaList: IpdPreReviewCriterion[] = gateDetailNode?.criteria ?? [];
  for (const c of criteriaList) {
    if (c.nodeKey !== gateNodeKey) continue;
    const id = `${c.nodeKey}::${c.itemKey}`;
    if (seenKeys.has(id)) continue;
    seenKeys.add(id);
    const live = c.nodeKey === gateNodeKey
      ? verdict?.checks.find(check => check.source === 'prereview_checklist' && check.key === `crit:${c.itemKey}`)
      : undefined;
    const checked = live ? live.status === 'pass' : c.verdict === 'pass' || (!c.isVeto && c.verdict === 'conditional_pass');
    items.push({
      id,
      itemKey: c.itemKey,
      nodeKey: c.nodeKey,
      title: c.title,
      isVeto: Boolean(c.isVeto),
      checked,
      note: live?.detail || c.evidenceNote || c.criteriaPrompt || (c.isVeto ? '一票否决核验项' : '常规准出交付件'),
      backedByCriterion: c.checkMode !== 'auto_plm',
    });
  }

  if (verdict) {
    for (const chk of verdict.checks) {
      // Missing configuration blocks launch, but is not itself a checklist item.
      if (chk.source === 'prereview_checklist' && chk.key === 'crit:__missing__') continue;
      if (chk.source === 'prereview_checklist' && seenKeys.has(`${gateNodeKey}::${chk.key.replace(/^crit:/, '')}`)) continue;
      const id = `${verdict.nodeKey}::${chk.key}`;
      if (seenKeys.has(id)) continue;
      seenKeys.add(id);
      const checked = chk.status === 'pass';
      items.push({
        id,
        itemKey: chk.key,
        nodeKey: verdict.nodeKey,
        title: chk.label,
        isVeto: Boolean(chk.isVeto),
        checked,
        note: chk.detail,
        backedByCriterion: false,
      });
    }
  }

  if (!ipdDetail && gateWfNode) {
    const n = gateWfNode;
    for (let i = 0; i < n.dv.length; i++) {
      const d = n.dv[i]!;
      const itemKey = `${n.k}-dv-${i}`;
      const id = `${n.k}::${itemKey}`;
      if (seenKeys.has(id)) continue;
      seenKeys.add(id);
      const checked = d.f.length > 0 || (n.s === 'finished' && !n.sp);
      items.push({
        id,
        itemKey,
        nodeKey: n.k,
        title: d.n,
        isVeto: d.r === 1,
        checked,
        note: d.f[0]?.name ? `已关联：${d.f[0].name}` : d.r === 1 ? '必交交付件待确认' : '常规交付件',
        backedByCriterion: false,
      });
    }
  }

  const vetoItems = items.filter((item) => item.isVeto);
  const regularItems = items.filter((item) => !item.isVeto);
  const totalCount = items.length;
  const passedCount = items.filter((item) => item.checked).length;
  const vetoBlockedCount = vetoItems.filter((item) => !item.checked).length;
  const allPassed = totalCount > 0 && passedCount === totalCount;

  return {
    stage,
    gates,
    gateNodeKey,
    gateNodeLockVersion,
    gateOwnerRole,
    vetoItems,
    regularItems,
    totalCount,
    passedCount,
    vetoBlockedCount,
    allPassed,
    canLaunchFeishu: Boolean(gateDetailNode && allPassed && verdict?.canPass
      && !verdict.blockers.length && !verdict.vetoFailures.length),
  };
}

export function ownerInitial(name: string): string {
  const clean = name.trim();
  if (!clean) return '待';
  return clean.slice(0, 1).toUpperCase();
}
