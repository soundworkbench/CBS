import { currentProjectStage, getProjectStagesForTemplate, isLocalFlowTemplate, isSixStageTemplate, nodeStage, normalizeProjectStage, PROJECT_STAGES, summarizeStages,
  reviewEvidence, stageTemplateKey, workflowStatus, type ProjectStageKey } from '../../shared/projectStages';
import type { APIClientLike } from '@nocobase/client';
import type { RdProject, WorkflowNode } from '../../shared/types';
import type {
  RdProductProjectLinkRecord,
  RdProductRecord,
  RdProductVersionRecord,
  UnlinkedProjectSummary,
} from '../../shared/product-workbench/types';
import { requestAction } from '../api/workbenchApi';
import type {
  IpdProjectDetailResponse,
  IpdPreReviewCriterion,
  IpdTrGateVerdict,
  IpdWorkflowNodeDetail,
} from '../ipd/index';

export type ProjectDetailStageKey = ProjectStageKey;
export type ProjectDetailTabKey =
  | 'overview'
  | 'team'
  | 'docs'
  | 'plan'
  | 'requirements'
  | 'tasks'
  | 'risks'
  | 'issues'
  | 'reviews'
  | 'timesheet'
  | 'bom';
export type ProjectDetailTabAlias =
  | ProjectDetailTabKey
  | 'wbs'
  | 'review'
  | 'documents'
  | 'execution'
  | 'execution/plan'
  | 'execution:plan'
  | 'execution.plan'
  | 'execution-plan'
  | 'execution_plan';

export const PROJECT_DETAIL_TAB_ALIASES: Readonly<Record<string, ProjectDetailTabKey>> = {
  overview: 'overview',
  team: 'team',
  docs: 'docs',
  documents: 'docs',
  plan: 'plan',
  execution: 'tasks',
  'execution/plan': 'plan',
  'execution:plan': 'plan',
  'execution.plan': 'plan',
  'execution-plan': 'plan',
  execution_plan: 'plan',
  requirements: 'requirements',
  tasks: 'tasks',
  wbs: 'tasks',
  risks: 'risks',
  issues: 'issues',
  reviews: 'reviews',
  review: 'reviews',
  timesheet: 'timesheet',
  bom: 'bom',
};

export function formatProjectDisplayCode(
  project: Pick<RdProject, 'id' | 'planningProductCode'>,
  ipdDetail?: IpdProjectDetailResponse | null,
): string {
  const detailProject = ipdDetail?.project?.workItemId === project.id ? ipdDetail.project : undefined;
  const candidates = [
    project.planningProductCode,
    detailProject?.planningProductCode,
    (detailProject as { projectCode?: string | null } | undefined)?.projectCode,
  ];
  for (const raw of candidates) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (trimmed) return trimmed;
  }
  const rawId = project.id.trim();
  if (/^\d{6,}$/.test(rawId)) {
    return `PRJ-${rawId.slice(-4)}`;
  }
  return rawId || 'PRJ-0000';
}

export function resolveProjectDetailTab(
  raw?: string | null,
  fallback: ProjectDetailTabKey = 'overview',
  subTab?: string | null,
): ProjectDetailTabKey {
  if (!raw) return fallback;
  const normalized = raw.trim().toLowerCase();
  const normalizedSubTab = subTab?.trim().toLowerCase();
  if (normalized === 'execution' && normalizedSubTab) {
    if (normalizedSubTab === 'plan') return 'plan';
    if (PROJECT_DETAIL_TAB_ALIASES[normalizedSubTab]) {
      return PROJECT_DETAIL_TAB_ALIASES[normalizedSubTab]!;
    }
  }
  return PROJECT_DETAIL_TAB_ALIASES[normalized] ?? fallback;
}

export interface ProjectDetailStageMeta {
  key: ProjectDetailStageKey;
  label: string;
  shortLabel: string;
}

export const PROJECT_DETAIL_STAGES = PROJECT_STAGES;

export function getDetailStages(templateKey?: string | null): readonly ProjectDetailStageMeta[] {
  return getProjectStagesForTemplate(templateKey);
}

export { isSixStageTemplate };

export const PROJECT_DETAIL_TABS: ReadonlyArray<{ key: ProjectDetailTabKey; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'team', label: '团队' },
  { key: 'docs', label: '文档' },
  { key: 'plan', label: '计划' },
  { key: 'tasks', label: '研发任务' },
  { key: 'requirements', label: '需求' },
  { key: 'risks', label: '风险' },
  { key: 'issues', label: '问题' },
  { key: 'reviews', label: '评审' },
  { key: 'timesheet', label: '工时' },
  { key: 'bom', label: 'BOM' },
] as const;

export interface ProjectDetailTabGroupMeta {
  readonly key: 'overview' | 'plan' | 'execution' | 'docs' | 'team' | 'quality' | 'engineering';
  readonly label: string;
  readonly tabs: readonly ProjectDetailTabKey[];
}

export const PROJECT_DETAIL_TAB_GROUPS: readonly ProjectDetailTabGroupMeta[] = [
  { key: 'overview', label: '概览', tabs: ['overview'] },
  { key: 'plan', label: '计划', tabs: ['plan'] },
  { key: 'execution', label: '执行', tabs: ['tasks', 'requirements', 'timesheet'] },
  { key: 'docs', label: '文档', tabs: ['docs'] },
  { key: 'team', label: '团队', tabs: ['team'] },
  { key: 'quality', label: '质量', tabs: ['risks', 'issues', 'reviews'] },
  { key: 'engineering', label: '工程', tabs: ['bom'] },
] as const;

export type ProjectDetailTabGroupKey = ProjectDetailTabGroupMeta['key'];

export function resolveProjectDetailTabGroup(tab: ProjectDetailTabKey): ProjectDetailTabGroupMeta {
  return (
    PROJECT_DETAIL_TAB_GROUPS.find((g) => g.tabs.includes(tab)) ??
    PROJECT_DETAIL_TAB_GROUPS[0]!
  );
}

export const PRODUCT_LINK_ROLE_LABELS: Readonly<Record<string, string>> = {
  primary_delivery: '主交付项目',
  version_iteration: '版本迭代',
  cost_down: '降本优化',
  platform_cbb: '平台 CBB',
  compliance_upgrade: '合规升级',
};

export const PRODUCT_VERSION_TRACK_LABELS: Readonly<Record<string, string>> = {
  on_sale: '在售轨',
  in_dev: '在研轨',
  pilot: '试产轨',
  eol: '退市轨',
};

export interface ResolvedProjectProductLink {
  link: RdProductProjectLinkRecord;
  product: RdProductRecord;
  targetVersion: RdProductVersionRecord | null;
  allVersions: RdProductVersionRecord[];
}

export interface ProjectProductLinksResult {
  links: ResolvedProjectProductLink[];
  catalogProducts: RdProductRecord[];
  financialsRestricted: boolean;
}

interface ProductCatalogListResponse {
  items?: RdProductRecord[];
  unlinkedProjects?: UnlinkedProjectSummary[];
  financialsRestricted?: boolean;
}

interface ProductDetailGetResponse {
  product?: RdProductRecord;
  versions?: RdProductVersionRecord[];
  projectLinks?: RdProductProjectLinkRecord[];
  financialsRestricted?: boolean;
}

/**
 * Strictly resolves explicit `rd_product_project_links` -> `rd_product_versions`
 * for a given `projectId` via guarded Product Workbench actions.
 * NEVER guesses by project name or code!
 */
export async function fetchProjectProductLinks(
  projectId: string,
  apiClient?: APIClientLike | null,
  signal?: AbortSignal,
): Promise<ProjectProductLinksResult> {
  const trimmedProjectId = projectId.trim();
  if (!trimmedProjectId) {
    return { links: [], catalogProducts: [], financialsRestricted: true };
  }

  const catalogRes = await requestAction<ProductCatalogListResponse>({
    action: 'productCatalogList',
    method: 'GET',
    client: apiClient,
    signal,
  });

  const catalogItems = Array.isArray(catalogRes.data?.items) ? catalogRes.data.items : [];
  const governedProducts = catalogItems.filter(
    (item): item is RdProductRecord & { id: number } => typeof item.id === 'number' && item.id > 0,
  );
  const financialsRestricted = catalogRes.data?.financialsRestricted !== false;

  const explicitlyUnlinked = Array.isArray(catalogRes.data?.unlinkedProjects)
    ? catalogRes.data.unlinkedProjects.some((p) => p.work_item_id === trimmedProjectId)
    : false;
  if (explicitlyUnlinked) {
    return { links: [], catalogProducts: governedProducts, financialsRestricted };
  }

  const candidateProducts = governedProducts.filter(
    (item) => item.linked_project_count === undefined || item.linked_project_count > 0,
  );
  if (candidateProducts.length === 0) {
    return { links: [], catalogProducts: governedProducts, financialsRestricted };
  }

  const detailResults = await Promise.allSettled(
    candidateProducts.map((prod) =>
      requestAction<ProductDetailGetResponse>({
        action: 'productDetailGet',
        method: 'GET',
        params: { id: prod.id },
        client: apiClient,
        signal,
      }).then((res) => ({ prod, detail: res.data })),
    ),
  );

  const resolved: ResolvedProjectProductLink[] = [];
  for (const settled of detailResults) {
    if (settled.status !== 'fulfilled') continue;
    const { prod, detail } = settled.value;
    const product = detail?.product ?? prod;
    const versions = Array.isArray(detail?.versions) ? detail.versions : [];
    const projectLinks = Array.isArray(detail?.projectLinks) ? detail.projectLinks : [];

    for (const link of projectLinks) {
      if (link.project_work_item_id !== trimmedProjectId) continue;
      const targetVersion =
        link.target_version_id != null
          ? versions.find((v) => v.id === link.target_version_id) ?? null
          : null;
      resolved.push({
        link,
        product,
        targetVersion,
        allVersions: versions,
      });
    }
  }

  resolved.sort((a, b) => {
    if (a.link.is_primary !== b.link.is_primary) return a.link.is_primary ? -1 : 1;
    return a.link.id - b.link.id;
  });

  return {
    links: resolved,
    catalogProducts: governedProducts,
    financialsRestricted,
  };
}

export function mapTextToDetailStageKey(text: string, templateKey?: string | null): ProjectDetailStageKey {
  return normalizeProjectStage(text, '', '', templateKey).key;
}

export function mapNodeToDetailStageKey(
  node: Pick<WorkflowNode, 'st' | 't' | 'n'>,
  templateKey?: string | null,
): ProjectDetailStageKey {
  return nodeStage(node, templateKey).key;
}

export function resolveCurrentStageIndex(project: RdProject, nodes: WorkflowNode[]): number {
  const templateKey = stageTemplateKey(project);
  const stages = getProjectStagesForTemplate(templateKey);
  const current = currentProjectStage(project, nodes, templateKey);
  const idx = stages.findIndex((s) => s.key === current.key);
  return idx >= 0 ? idx : 0;
}

// The native detail response may be newer than the snapshot. Merge by node
// within the selected project only, retaining snapshot-only activities.
export function detailStageSummaries(project: RdProject, nodes: WorkflowNode[], detail: IpdProjectDetailResponse | null) {
  const templateKey = stageTemplateKey({ ...project, templateKey: project.templateKey ??
    (detail?.project?.workItemId === project.id ? detail.project.templateKey : undefined) });
  if (!detail || !detail.project || detail.project.workItemId !== project.id || (project.source !== 'native' && !isLocalFlowTemplate(templateKey))) {
    const stages = getProjectStagesForTemplate(templateKey);
    if (project.stageSummaries && project.stageSummaries.length === stages.length) {
      return project.stageSummaries;
    }
    return summarizeStages(nodes, templateKey);
  }
  type Progress = Parameters<typeof summarizeStages>[0][number];
  const progress = new Map<string, Progress>(nodes.map(n => [n.k, n]));
  for (const node of detail.nodes) {
    if (node.projectWorkItemId && node.projectWorkItemId !== project.id) continue;
    if (node.isTailoredOut) {
      progress.delete(node.nodeKey);
      continue;
    }
    const prev = progress.get(node.nodeKey);
    const status = node.status ? workflowStatus(node.status) : prev ?? workflowStatus('not_started');
    const gate = {
      g: node.nodeType ? Number(node.nodeType === 'gate') : prev?.g ?? 0,
      bd: node.laneKey ?? prev?.bd ?? 'eng',
    };
    progress.set(node.nodeKey, {
      k: node.nodeKey,
      st: node.stageLabel || node.stageKey || prev?.st || '',
      t: node.code || prev?.t || '', n: node.name || prev?.n || '',
      ...gate, s: status.s, reviewStatus: reviewEvidence({ k: node.nodeKey, ...status, ...gate }, node.criteria ?? [], node.deliverables ?? []),
      approvalStatus: prev?.approvalStatus,
      dl: prev?.dl ?? 0, rf: node.progressDone ?? prev?.rf ?? 0,
    });
  }
  return summarizeStages([...progress.values()], templateKey);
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

const SEMANTIC_CATEGORY_ORDER = [
  { key: 'biz', title: '需求与方案确认' },
  { key: 'eng', title: '研发设计与实现' },
  { key: 'mfg', title: '工艺与试产准备' },
  { key: 'gate', title: '阶段评审与准出' },
] as const;

function normalizeWbsCode(code?: string | null): string {
  return String(code ?? '').trim();
}

export function resolveStageNodeParentKey(
  node: WorkflowNode,
  byKey: ReadonlyMap<string, WorkflowNode>,
  byWbsCode?: ReadonlyMap<string, WorkflowNode>,
): string | null {
  const direct = node.parentKey?.trim();
  if (direct && direct !== node.k && byKey.has(direct)) {
    return direct;
  }
  if (byWbsCode) {
    let code = normalizeWbsCode(node.t);
    while (code.includes('.')) {
      code = code.slice(0, code.lastIndexOf('.'));
      const parent = byWbsCode.get(code);
      if (parent && parent.k !== node.k) return parent.k;
    }
  }
  return null;
}

export function buildNodeHierarchy(nodes: readonly WorkflowNode[]): {
  topLevelNodes: WorkflowNode[];
  childrenByParent: Map<string, WorkflowNode[]>;
} {
  const byKey = new Map<string, WorkflowNode>();
  const byWbsCode = new Map<string, WorkflowNode>();
  for (const n of nodes) {
    byKey.set(n.k, n);
    const code = normalizeWbsCode(n.t);
    if (code && /^\d+(?:\.\d+)+$/.test(code) && !byWbsCode.has(code)) {
      byWbsCode.set(code, n);
    }
  }

  const parentOf = new Map<string, string | null>();
  for (const n of nodes) {
    parentOf.set(n.k, resolveStageNodeParentKey(n, byKey, byWbsCode));
  }

  const createsCycle = (nodeKey: string, parentKey: string): boolean => {
    let curr: string | null | undefined = parentKey;
    const seen = new Set<string>([nodeKey]);
    while (curr) {
      if (seen.has(curr)) return true;
      seen.add(curr);
      curr = parentOf.get(curr);
    }
    return false;
  };

  const childrenByParent = new Map<string, WorkflowNode[]>();
  const topLevelNodes: WorkflowNode[] = [];
  for (const n of nodes) {
    const pKey = parentOf.get(n.k);
    if (pKey && !createsCycle(n.k, pKey)) {
      const list = childrenByParent.get(pKey) ?? [];
      list.push(n);
      childrenByParent.set(pKey, list);
    } else {
      topLevelNodes.push(n);
    }
  }

  return { topLevelNodes, childrenByParent };
}

export function buildStageSteps(
  stageKey: ProjectDetailStageKey,
  allNodes: WorkflowNode[],
  templateKey?: string | null,
): StageStepGroup[] {
  const stageNodes = allNodes.filter((n) => mapNodeToDetailStageKey(n, templateKey) === stageKey);
  if (stageNodes.length === 0) return [];

  // Build complete parent-child hierarchy within the stage first, then bucket by root node's swimlane
  const { topLevelNodes, childrenByParent } = buildNodeHierarchy(stageNodes);

  const collectSubtree = (root: WorkflowNode, out: WorkflowNode[], visited: Set<string>) => {
    if (visited.has(root.k)) return;
    visited.add(root.k);
    out.push(root);
    for (const child of childrenByParent.get(root.k) ?? []) {
      collectSubtree(child, out, visited);
    }
  };

  const buckets = new Map<string, WorkflowNode[]>();
  const visited = new Set<string>();
  for (const root of topLevelNodes) {
    const isGate = root.g === 1 || root.bd === 'gate';
    const categoryKey = isGate
      ? 'gate'
      : root.bd === 'biz'
        ? 'biz'
        : root.bd === 'mfg'
          ? 'mfg'
          : 'eng';
    const list = buckets.get(categoryKey) ?? [];
    collectSubtree(root, list, visited);
    buckets.set(categoryKey, list);
  }

  const ordered = SEMANTIC_CATEGORY_ORDER.filter(({ key }) => (buckets.get(key)?.length ?? 0) > 0).map(
    ({ key, title }) => ({ id: key, title, nodes: buckets.get(key)! }),
  );

  let activeAssigned = false;
  return ordered.map((bucket, idx) => {
    const applicable = bucket.nodes.filter((n) => n.s !== 'skipped');
    const doneCount = applicable.filter((n) => n.s === 'finished').length;
    const totalCount = applicable.length;
    const allDone = doneCount === totalCount && totalCount > 0;
    const hasDoing = applicable.some((n) => n.s === 'doing');
    let state: StepState = 'pending';
    if (allDone) {
      state = 'done';
    } else if (hasDoing || !activeAssigned) {
      state = 'active';
      activeAssigned = true;
    }
    return {
      id: `${stageKey}-${bucket.id}`,
      order: idx + 1,
      title: bucket.title,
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

export function mapDetailNodeStage(
  node: IpdWorkflowNodeDetail,
  templateKey?: string | null,
): ProjectDetailStageKey {
  return mapNodeToDetailStageKey(
    { st: node.stageLabel || node.stageKey, t: node.code, n: node.name },
    templateKey,
  );
}

export function buildStageChecklist(
  stage: ProjectDetailStageMeta,
  allNodes: WorkflowNode[],
  ipdDetail: IpdProjectDetailResponse | null,
  trVerdict: IpdTrGateVerdict | null,
  selectedGateKey?: string,
  templateKey?: string | null,
): StageChecklistSummary {
  const effectiveTplKey = templateKey ?? ipdDetail?.project?.templateKey;
  const stageWfNodes = allNodes.filter((n) => mapNodeToDetailStageKey(n, effectiveTplKey) === stage.key);
  const stageDetailNodes = (ipdDetail?.nodes ?? []).filter((n) => mapDetailNodeStage(n, effectiveTplKey) === stage.key);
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
    const checked = ['na', 'not_applicable'].includes(c.verdict) ||
      (live ? live.status === 'pass' : c.verdict === 'pass' || (!c.isVeto && c.verdict === 'conditional_pass'));
    items.push({
      id,
      itemKey: c.itemKey,
      nodeKey: c.nodeKey,
      title: c.title,
      isVeto: Boolean(c.isVeto),
      checked,
      note: live?.detail || c.evidenceNote || c.criteriaPrompt || (c.isVeto ? '一票否决核验项' : '常规评审要素'),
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
        note: d.f[0]?.name ? `已关联：${d.f[0].name}` : d.r === 1 ? '必交交付件待确认' : '常规评审要素',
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
