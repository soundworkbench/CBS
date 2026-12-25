import { currentTemplateName } from '../shared/ipd/customerFlowTemplate';
import { needsPlanNodes, projectPlans } from './ipd/stage-baseline-service';
import { resolvePlanLevel } from '../shared/ipd/planCompletionRate';
import { nodeAttributes, unarchivedNodes } from './workflow-node-query';
import { weeklyColumns, weeklyFromRow } from './weekly';
import type { Database } from '@nocobase/database';
import { manualReleaseDay, projectSchedules, type ReleaseSchedule } from './project-release';
import type { RdProject, RdSnapshotResponse, RoadmapItem, WorkflowData, WorkflowNode } from '../shared/types';
import { currentReviewName } from '../shared/ipd/reviewRenames';
import { parseLocalEditedFields } from '../shared/local-edit-fields';
import { PROJECT_STAGES, reviewEvidence, stageTemplateKey, summarizeStages, workflowStatus } from '../shared/projectStages';
import { mapTemplateRow } from './ipd/pmo-prereview-seed';
import { projectTemplateKey, resolveNodeDeliverables, snapshotDeliverables } from './ipd/node-deliverables';
import { mapDeliverableRow, normalizeProjectCategory } from './ipd/ipd-mappers';

// ==================== Helpers ====================

export function toPlain<T = Record<string, any>>(row: any): T {
  if (!row) return row;
  return typeof row.toJSON === 'function' ? row.toJSON() : row;
}

export function toIso(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string' && val.trim()) return val;
  return new Date().toISOString();
}

export function deriveTodayIso(nowMs: number): string {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computeWorkflowSummary(wf: WorkflowData): RdProject['ws'] {
  let total = 0;
  let done = 0;
  let doing = 0;
  let delay = 0;
  let suspect = 0;
  let reqT = 0;
  let reqF = 0;
  for (const n of wf.nodes) {
    if (n.s === 'skipped') continue;
    total++;
    if (n.s === 'finished') done++;
    else if (n.s === 'doing') doing++;
    if (n.dl > 0) delay++;
    if (n.sp === 1) suspect++;
    reqT += n.rc;
    reqF += n.rf;
  }
  return {
    total,
    done,
    doing,
    delay,
    suspect,
    req_t: reqT,
    req_f: reqF,
  };
}

export function snapshotNode(rawRow: Record<string, any>): WorkflowNode {
  const node = nodeRowToWorkflowNode(rawRow);
  if (node.k === 'node_1_13') node.st = '立项';
  node.n = currentReviewName(node.k, node.n);
  node.pk = currentReviewName(node.k, node.pk);
  return node;
}

function nodeRowToWorkflowNode(rawRow: Record<string, any>): WorkflowNode {
  const rawJson = rawRow.raw_json as Partial<WorkflowNode> & Record<string, any> | null | undefined;
  const status = workflowStatus(String(rawRow.status || rawJson?.s || '').trim());
  const storedLevel = typeof rawRow.plan_level === 'string' && rawRow.plan_level.trim()
    ? rawRow.plan_level.trim()
    : typeof rawJson?.planLevel === 'string' ? rawJson.planLevel.trim() : undefined;
  const planLevel = storedLevel || (rawRow.source !== 'native'
    ? resolvePlanLevel(String(rawRow.node_key || rawJson?.k || ''), String(rawRow.code || rawJson?.t || ''))
    : undefined);
  if (rawJson && typeof rawJson === 'object' && rawJson.k) {
    return {
      ...(planLevel && { planLevel }),
      k: rawRow.node_key || rawJson.k,
      n: rawRow.name || rawJson.n || rawRow.node_key,
      pk: rawJson.pk || rawRow.name || rawRow.node_key,
      st: rawRow.stage_label || rawRow.stage_key || rawJson.st || '',
      bd: (rawRow.lane_key || rawJson.bd || 'eng') as WorkflowNode['bd'],
      ...status,
      g: rawRow.node_type === 'gate' ? 1 : (rawJson.g ?? 0),
      t: rawRow.code ?? rawJson.t ?? '',
      rl: rawRow.owner_role || rawJson.rl || 'PDT',
      ow:
        typeof rawRow.owner_name === 'string' && rawRow.owner_name.trim()
          ? rawRow.owner_name.split('、').filter(Boolean)
          : (rawJson.ow ?? []),
      es: rawRow.planned_start ?? rawJson.es ?? null,
      ef: rawRow.planned_end ?? rawJson.ef ?? null,
      as: rawRow.actual_start ?? rawJson.as ?? null,
      af: rawRow.actual_end ?? rawJson.af ?? null,
      du: rawJson.du ?? null,
      dl: Number(rawRow.delay_days ?? rawJson.dl ?? 0),
      sp: Number(rawJson.sp ?? 0),
      rc: Number(rawRow.progress_total ?? rawJson.rc ?? 0),
      rf: Number(rawRow.progress_done ?? rawJson.rf ?? 0),
      dv: Array.isArray(rawJson.dv) ? rawJson.dv : [],
      pr: Array.isArray(rawJson.pr) ? rawJson.pr : [],
      nx: Array.isArray(rawJson.nx) ? rawJson.nx : [],
    };
  }
  const meta = rawJson && typeof rawJson === 'object' ? rawJson : {};
  const parentKey =
    typeof rawRow.parent_node_key === 'string' && rawRow.parent_node_key.trim()
      ? rawRow.parent_node_key.trim()
      : typeof meta.parentNodeKey === 'string' && meta.parentNodeKey.trim()
        ? meta.parentNodeKey.trim()
        : null;
  const isSummary = rawRow.is_summary === true || meta.isSummary === true;
  const wbsLevel =
    typeof meta.wbsLevel === 'number' && Number.isFinite(meta.wbsLevel)
      ? meta.wbsLevel
      : undefined;
  const reviewType =
    typeof meta.reviewType === 'string' && meta.reviewType.trim()
      ? meta.reviewType.trim()
      : null;
  return {
    k: String(rawRow.node_key),
    n: String(rawRow.name ?? rawRow.node_key),
    pk: String(rawRow.name ?? rawRow.node_key),
    st: String(rawRow.stage_label || rawRow.stage_key || ''),
    bd: (rawRow.lane_key || 'eng') as WorkflowNode['bd'],
    ...status,
    g: rawRow.node_type === 'gate' ? 1 : 0,
    t: String(rawRow.code ?? ''),
    rl: String(rawRow.owner_role ?? 'PDT'),
    ow:
      typeof rawRow.owner_name === 'string' && rawRow.owner_name.trim()
        ? rawRow.owner_name.split('、').filter(Boolean)
        : [],
    es: rawRow.planned_start ?? null,
    ef: rawRow.planned_end ?? null,
    as: rawRow.actual_start ?? null,
    af: rawRow.actual_end ?? null,
    du: null,
    dl: Number(rawRow.delay_days ?? 0),
    sp: 0,
    rc: Number(rawRow.progress_total ?? 0),
    rf: Number(rawRow.progress_done ?? 0),
    dv: [],
    pr: Array.isArray(meta.predecessors) ? meta.predecessors.map(String) : [],
    nx: Array.isArray(meta.successors) ? meta.successors.map(String) : [],
    ...(parentKey !== null ? { parentKey } : {}),
    ...(isSummary ? { isSummary: true } : {}),
    ...(planLevel ? { planLevel } : {}),
    ...(typeof meta.wbsLinked === 'boolean' && { wbsLinked: meta.wbsLinked }),
    ...(wbsLevel !== undefined ? { wbsLevel } : {}),
    ...(reviewType !== null ? { reviewType } : {}),
  };
}

function projectRowToRecord(
  rawRow: Record<string, any>,
  nodes: WorkflowNode[],
  release: ReleaseSchedule,
): { project: RdProject | null; roadmap: RoadmapItem | null; workflow: WorkflowData | null } {
  const raw = (rawRow.raw_json ?? {}) as {
    project?: RdProject | null;
    roadmap?: RoadmapItem | null;
    projectCategory?: string | null;
    workflowMeta?: { stages?: string[]; hidden_dummy?: number } | null;
    phases?: Array<{ label?: string }>;
  };
  const workItemId = String(rawRow.work_item_id);
  const projectSource: 'native' | 'meegle' =
    rawRow.source === 'native' || rawRow.data_source === 'native' ? 'native' : 'meegle';
  const projectGrade: 'S' | 'A' | 'B' | undefined =
    rawRow.grade === 'S' || rawRow.grade === 'A' || rawRow.grade === 'B'
      ? rawRow.grade
      : undefined;
  const localEditedSet = parseLocalEditedFields(rawRow.local_edited_fields);
  const localEditedFields = Array.from(localEditedSet).sort();
  const lockVersion = Number(rawRow.lock_version ?? 1);

  let workflow: WorkflowData | null = null;
  if (nodes.length > 0) {
    const stagesFromMeta = raw.workflowMeta?.stages;
    const stagesFromPhases = Array.isArray(raw.phases)
      ? raw.phases.map((p) => String(p.label ?? '').trim()).filter(Boolean)
      : [];
    const derivedStages = Array.from(new Set(nodes.map((n) => n.st)));
    workflow = {
      stages:
        Array.isArray(stagesFromMeta) && stagesFromMeta.length > 0
          ? stagesFromMeta
          : stagesFromPhases.length > 0
            ? stagesFromPhases
            : derivedStages.length > 0
              ? derivedStages
              : PROJECT_STAGES.map(s => s.shortLabel),
      hidden_dummy: Number(raw.workflowMeta?.hidden_dummy ?? 0),
      nodes,
    };
  }

  const ws = workflow ? computeWorkflowSummary(workflow) : (raw.project?.ws ?? null);

  let project: RdProject | null = null;
  if (raw.project !== null) {
    const base = raw.project;
    const computedRt =
      base?.rt !== undefined && !rawRow.rematch_rollback_json
        ? Number(base.rt)
        : ws && ws.total > 0
          ? Math.round((ws.done / ws.total) * 100)
          : 0;
    project = {
      weekly: weeklyFromRow(rawRow),
      ...(typeof rawRow.template_key === 'string' && rawRow.template_key.trim()
        ? { templateKey: rawRow.template_key.trim() }
        : {}),
      id: workItemId,
      n: String(rawRow.name ?? base?.n ?? workItemId),
      tpl: currentTemplateName(String(rawRow.template_name ?? base?.tpl ?? '产品开发流程')),
      st: String(rawRow.stage ?? base?.st ?? '开发'),
      fin:
        rawRow.status === 'done' || rawRow.status === 'archived'
          ? 1
          : rawRow.status === 'open'
            ? 0
            : (base?.fin ?? 0),
      ln: String(rawRow.line_name ?? base?.ln ?? '光测产品线'),
      lv: rawRow.is_key_project
        ? '公司级'
        : localEditedSet.has('is_key_project') || projectSource === 'native'
          ? '部门级'
          : (base?.lv ?? '部门级'),
      rt: computedRt,
      up: String(base?.up ?? toIso(rawRow.synced_at).slice(0, 10)),
      tst: rawRow.is_test ? 1 : 0,
      hasWf: workflow ? 1 : (base?.hasWf ?? 0),
      ws,
      rel: release.rel,
      releaseSource: !release.rel ? undefined : manualReleaseDay(rawRow) ? 'manual' : 'review',
      od: release.od,
      source: projectSource,
      ...(projectGrade ? { grade: projectGrade } : {}),
      status:
        rawRow.status === 'done'
          ? 'done'
          : rawRow.status === 'archived'
            ? 'archived'
            : 'open',
      category: normalizeProjectCategory(
        rawRow.project_category ?? base?.category ?? raw.projectCategory,
        rawRow.status,
        base?.fin,
      ),
      pvt: (rawRow.pvt_date ?? raw.roadmap?.pvt ?? null) as string | null,
      projectMembers: Array.isArray(rawRow.project_members) ? rawRow.project_members : [],
      lpdtRoleCode: typeof rawRow.lpdt_role_code === 'string' ? rawRow.lpdt_role_code : null,
      planningProductCode:
        typeof rawRow.planning_product_code === 'string' ? rawRow.planning_product_code : null,
      lockVersion,
      ...(localEditedFields.length > 0 ? { localEditedFields } : {}),
    };
  }

  let roadmap: RoadmapItem | null = null;
  if (raw.roadmap) {
    roadmap = {
      ...raw.roadmap,
      id: workItemId,
      n: String(rawRow.name ?? raw.roadmap.n),
      ln: String(rawRow.line_name ?? raw.roadmap.ln),
      st: String(rawRow.stage ?? raw.roadmap.st),
      ...release,
      pvt: (rawRow.pvt_date ?? raw.roadmap.pvt ?? null) as string | null,
      hasWf: workflow ? 1 : raw.roadmap.hasWf,
    };
  } else if (projectSource === 'native' && (rawRow.planned_release_date || (project && !project.fin && !project.tst))) {
    const doingNames = (workflow?.nodes ?? [])
      .filter((n) => n.s === 'doing')
      .slice(0, 3)
      .map((n) => n.n);
    roadmap = {
      id: workItemId,
      n: String(rawRow.name ?? workItemId),
      sn: String(rawRow.name ?? workItemId).slice(0, 18),
      ln: String(rawRow.line_name ?? '数采传感'),
      lv: rawRow.is_key_project ? '公司级' : '部门级',
      st: String(rawRow.stage ?? '立项'),
      rt: project?.rt ?? 0,
      doing: doingNames,
      ...release,
      pvt: (rawRow.pvt_date ?? null) as string | null,
      dvt: null,
      dlv: null,
      hasWf: workflow ? 1 : 0,
    };
  }

  if (roadmap) {
    const lead = nodes.find(node => /PDT经理|项目经理|LPDT/i.test(node.rl) && node.ow.length);
    const syncedOwner = projectSource === 'meegle' ? rawRow.lpdt_role_code : undefined;
    const owner = localEditedSet.has('lpdt_role_code')
      ? rawRow.lpdt_role_code
      : syncedOwner || lead?.ow.join('、') || roadmap.owner || rawRow.lpdt_role_code;
    roadmap.owner = owner || undefined;
    const start = nodes.map(node => node.es).filter((date): date is string => !!date).sort()[0];
    if (start) roadmap.start = start;
    roadmap.lockVersion = lockVersion;
    if (localEditedFields.length > 0) roadmap.localEditedFields = localEditedFields;
  }
  return { project, roadmap, workflow };
}

async function reviewApprovals(db: Database) {
  const rows = await db.getCollection('rd_feishu_approval_cards')?.model.findAll({
    attributes: ['id', 'target_type', 'target_id', 'status'],
    where: { target_type: 'ipd_review' }, raw: true,
  });
  const latest = new Map<string, { id: number; status: string }>();
  for (const row of rows ?? []) {
    const card = toPlain(row);
    if (card.target_type !== 'ipd_review') continue;
    const target = String(card.target_id);
    const id = Number(card.id ?? 0);
    if (id > (latest.get(target)?.id ?? -1)) latest.set(target, { id, status: card.status });
  }
  return latest;
}

async function loadNodeEvidence(db: Database, projects: Record<string, any>[]) {
  const nativeIds = projects.filter(p => p.source === 'native' || p.data_source === 'native')
    .map(p => String(p.work_item_id));
  const templateKeys = new Map(projects.map(p => [String(p.work_item_id), projectTemplateKey(p)]));
  async function byNode(collection: string, fields: string[], ids: string[]) {
    const rows = ids.length ? await db.getCollection(collection)?.model.findAll({
      attributes: ['project_work_item_id', 'node_key', ...fields],
      where: { project_work_item_id: ids }, raw: true,
      ...(collection === 'rd_node_deliverables' && { order: [['id', 'ASC']] }),
    }) : [];
    const index = new Map<string, Record<string, any>[]>();
    for (const row of rows ?? []) {
      const r = toPlain(row);
      const key = JSON.stringify([String(r.project_work_item_id), r.node_key]);
      const items = index.get(key) ?? [];
      items.push(r);
      index.set(key, items);
    }
    return index;
  }

  const keys = [...new Set(templateKeys.values())].filter((key): key is string => !!key);
  const [criteria, deliverables, templateRows] = await Promise.all([
    byNode('rd_prereview_checklists', ['verdict', 'is_veto'], nativeIds),
    byNode('rd_node_deliverables', ['id', 'deliverable_name', 'artifact_ref_id', 'is_required', 'last_verified_status', 'status', 'active_attachment_ids'],
      [...templateKeys.keys()]),
    keys.length ? db.getCollection('rd_ipd_templates')?.model.findAll({
      where: { template_key: keys }, raw: true,
    }) : [],
  ]);
  const templates = new Map((templateRows ?? []).map(row => {
    const template = mapTemplateRow(toPlain(row));
    return [template.templateKey, template] as const;
  }));
  const native = new Set(nativeIds);
  return (id: string, node: WorkflowNode, row: Record<string, any>) => {
    const key = JSON.stringify([id, node.k]);
    const records = (deliverables.get(key) ?? []).map(mapDeliverableRow);
    const templateKey = templateKeys.get(id);
    const merged = resolveNodeDeliverables(templateKey, row, records, templateKey ? templates.get(templateKey) : null);
    if (merged.progressTotal != null) {
      node.dv = snapshotDeliverables(merged.deliverables, node.dv);
      node.rc = merged.progressTotal ?? node.rc;
      node.rf = merged.progressDone ?? node.rf;
    }
    if (native.has(id)) {
      const state = reviewEvidence(node,
        (criteria.get(key) ?? []).map(c => ({ verdict: c.verdict, isVeto: c.is_veto })), records,
      );
      if (state) node.reviewStatus = state;
    }
  };
}

function projectAttributes(db: Database) {
  const fields = ['id', 'work_item_id', 'source', 'data_source', 'grade', 'local_edited_fields',
    'lock_version', 'template_key', 'name', 'template_name', 'stage', 'status', 'line_name',
    'is_key_project', 'synced_at', 'is_test', 'project_category', 'pvt_date', 'project_members',
    'lpdt_role_code', 'planning_product_code', 'planned_release_date', ...weeklyColumns];
  const attributes = db.getCollection('rd_projects')!.model.rawAttributes;
  const available = attributes ? fields.filter(key => Object.hasOwn(attributes, key)) : fields;
  if (!db.sequelize?.literal || db.sequelize.getDialect?.() !== 'postgres') {
    return [...available, 'raw_json', 'rematch_rollback_json'];
  }
  // Preserve the distinction between an absent project and an explicit JSON null.
  const snapshot = `jsonb_build_object('templateKey', raw_json->'templateKey', 'roadmap', raw_json->'roadmap', 'workflowMeta', raw_json->'workflowMeta',
    'phases', raw_json->'phases', 'snapshotToday', raw_json->'snapshotToday', 'projectCategory', raw_json->'projectCategory')
    || CASE WHEN raw_json->'project' IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('project', raw_json->'project') END`;
  return [...available, [db.sequelize.literal(snapshot), 'raw_json'],
    [db.sequelize.literal("rematch_rollback_json IS NOT NULL AND rematch_rollback_json <> 'null'::jsonb"), 'rematch_rollback_json']];
}

// ==================== Snapshot Read ====================

export async function buildSnapshotFromDb(
  db: Database,
  nowMs = Date.now(),
  view: 'full' | 'roadmap' | 'projects' = 'full',
): Promise<RdSnapshotResponse> {
  const projModel = db.getCollection('rd_projects')!.model;
  const [projRowsRaw, nodeRowsRaw, approvals] = await Promise.all([
    projModel.findAll({ attributes: projectAttributes(db), order: [['id', 'ASC']], raw: true }),
    view === 'projects'
      ? []
      : db.getCollection('rd_workflow_nodes')!.model.findAll({
          order: [['sync_order', 'ASC'], ['id', 'ASC']], raw: true, where: unarchivedNodes(db),
          attributes: nodeAttributes(db, [
            'id', 'project_work_item_id', 'archived', 'deleted_at', 'is_tailored_out', 'node_key', 'name', 'stage_label',
            'stage_key', 'lane_key', 'node_type', 'source', 'status', 'code', 'owner_role', 'owner_name', 'planned_start',
            'planned_end', 'actual_start', 'actual_end', 'delay_days', 'progress_total', 'progress_done',
            'parent_node_key', 'is_summary', 'plan_level',
          ], [
            's', 'k', 'n', 'pk', 'st', 'bd', 'g', 't', 'rl', 'ow', 'es', 'ef', 'as', 'af', 'du', 'dl',
            'sp', 'rc', 'rf', 'dv', 'pr', 'nx', 'parentNodeKey', 'isSummary', 'planLevel', 'wbsLevel',
            'reviewType', 'wbsLinked', 'deliverables', 'optionalDeliverables', 'predecessors', 'successors', 'archivedOriginalNodeKey',
          ]),
        }),
    view === 'full' ? reviewApprovals(db) : undefined,
  ]);

  const projectRows = projRowsRaw.map(row => toPlain(row)).filter(row => !row.deleted_at);
  const planIds = view === 'projects' ? projectRows.filter(needsPlanNodes).map(p => p.work_item_id) : [];
  const planNodes = planIds.length
    ? await db.getCollection('rd_workflow_nodes')!.model.findAll({
        where: { project_work_item_id: planIds, ...unarchivedNodes(db) },
        order: [['id', 'ASC']], raw: true,
        attributes: nodeAttributes(db, [
          'project_work_item_id', 'node_key', 'name', 'stage_label', 'stage_key', 'code', 'node_type',
          'lane_key', 'planned_start', 'planned_end', 'actual_end', 'status', 'is_tailored_out', 'archived', 'deleted_at',
        ], ['archivedOriginalNodeKey', 'k', 'n', 'st', 't', 'g', 'es', 'ef', 'af', 's']),
      })
    : nodeRowsRaw;
  const [schedules, plans] = await Promise.all([
    projectSchedules(db, projectRows, planNodes, nowMs), projectPlans(db, projectRows, planNodes, nowMs),
  ]);
  const applyEvidence = view === 'full' && nodeRowsRaw.length ? await loadNodeEvidence(db, projectRows) : undefined;
  const nodesByProj = new Map<string, WorkflowNode[]>();
  for (const r of nodeRowsRaw) {
    const plain = toPlain(r);
    // P2-2: Exclude tailored-out or soft-archived nodes from swimlane & completion denominator
    if (plain.is_tailored_out === true || plain.archived === true) continue;
    const pid = String(plain.project_work_item_id);
    const list = nodesByProj.get(pid) ?? [];
    const node = snapshotNode(plain);
    applyEvidence?.(pid, node, plain);
    if (approvals?.size) {
      // Writeback uses project::node or the row ID. Older review flows used : and /.
      const targets = [`${pid}::${node.k}`, `${pid}:${node.k}`, `${pid}/${node.k}`];
      if (plain.id != null) targets.push(String(plain.id));
      let latest: { id: number; status: string } | undefined;
      for (const target of targets) {
        const card = approvals.get(target);
        if (card && (!latest || card.id > latest.id)) latest = card;
      }
      if (latest?.status === 'pending' || latest?.status === 'rejected') node.approvalStatus = latest.status;
    }
    list.push(node);
    nodesByProj.set(pid, list);
  }

  const projects: RdProject[] = [];
  const roadmap: RoadmapItem[] = [];
  const workflows: Record<string, WorkflowData> = {};
  let hasLive = false;
  let latestSyncedMs = 0;
  let snapshotToday: string | null = null;

  for (const plain of projectRows) {
    if (plain.data_source === 'live') hasLive = true;
    const syncedMs = plain.synced_at ? Date.parse(toIso(plain.synced_at)) : 0;
    if (!Number.isNaN(syncedMs) && syncedMs > latestSyncedMs) {
      latestSyncedMs = syncedMs;
    }
    const rawToday = plain.raw_json?.snapshotToday;
    if (typeof rawToday === 'string' && rawToday && !snapshotToday) {
      snapshotToday = rawToday;
    }

    const pid = String(plain.work_item_id);
    const { project, roadmap: rm, workflow } = projectRowToRecord(
      plain,
      nodesByProj.get(pid) ?? [],
      schedules.get(pid)!,
    );
    if (project) {
      if (view === 'roadmap' && !rm && workflow) {
        project.activeTasks = workflow.nodes.filter(node => node.s === 'doing').map(node => node.n);
      }
      if (view === 'full') project.stageSummaries = summarizeStages(workflow?.nodes ?? [], stageTemplateKey(project));
      projects.push({ ...project, ...plans.get(pid) });
    }
    if (view !== 'projects' && rm) roadmap.push(rm);
    // Flow owns the deep dependency graph and deliverables. The roadmap uses
    // project summaries, milestone dates and active task names only.
    if (view === 'full' && workflow) workflows[pid] = workflow;
  }

  return {
    today: snapshotToday || deriveTodayIso(nowMs),
    fetchedAt: latestSyncedMs > 0 ? new Date(latestSyncedMs).toISOString() : new Date(nowMs).toISOString(),
    roadmap,
    projects,
    workflows,
    sourceStatus: hasLive ? 'live' : 'dev-fallback',
  };
}
